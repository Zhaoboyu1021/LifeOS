from __future__ import annotations

import json
import sys
from datetime import date, datetime, timezone
from io import BytesIO
from pathlib import Path

import pymupdf
import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook
from PIL import Image, ImageDraw, ImageFont

from app.config import Settings
from app.files.extract import _drafts_from_ocr
from app.files.multimodal import candidates_from_model_text, summarize_transcript
from app.files.ocr import onnx_cells
from app.files.parse_schedule import CandidateDraft
from app.main import create_app
from tests.conftest import auth_headers


def _pdf() -> bytes:
    document = pymupdf.open()
    page = document.new_page()
    page.insert_text(
        pymupdf.Point(72, 80),
        "2026年12月20日 09:00-11:00 高等数学 期末考试 地点：A301",
        fontname="china-s",
        fontsize=12,
    )
    page.insert_text(
        pymupdf.Point(72, 120),
        "12月21日 大学物理 地点：B202",
        fontname="china-s",
        fontsize=12,
    )
    payload = document.tobytes()
    document.close()
    return payload


def _xlsx() -> bytes:
    workbook = Workbook()
    sheet = workbook.active
    assert sheet is not None
    sheet.append(["课程", "日期", "开始", "结束", "地点"])
    sheet.append(["线性代数", date(2026, 12, 22), "14:00", "16:00", "理科楼101"])
    sheet.append(["概率论", "12月23日", "10:00", "12:00", "C303"])
    buffer = BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def _upload(client: TestClient, name: str, payload: bytes, media: str) -> dict:
    response = client.post(
        "/api/v1/documents",
        headers=auth_headers(),
        files={"file": (name, payload, media)},
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_text_pdf_keeps_unknown_year_blank_until_confirmation(client: TestClient) -> None:
    body = _upload(client, "期末考试安排.pdf", _pdf(), "application/pdf")
    rows = {item["title"]: item for item in body["candidates"]}
    math = rows["高等数学"]
    physics = rows["大学物理"]
    assert math["event_date"] == "2026-12-20"
    assert math["start_time"] == "09:00"
    assert math["end_time"] == "11:00"
    assert math["location"] == "A301"
    assert physics["event_date"] is None
    assert physics["date_text"] == "12月21日"
    assert "date" in physics["needs_review"]

    before = client.get(
        "/api/v1/events",
        headers=auth_headers(),
        params={"start": "2026-12-01T00:00:00Z", "end": "2026-12-31T00:00:00Z", "status": "confirmed"},
    )
    assert before.json()["items"] == []

    confirmed = client.post(f"/api/v1/imports/{body['import_id']}/confirm", headers=auth_headers())
    assert confirmed.status_code == 200, confirmed.text
    after = client.get(
        "/api/v1/events",
        headers=auth_headers(),
        params={"start": "2026-12-01T00:00:00Z", "end": "2026-12-31T00:00:00Z", "status": "confirmed"},
    )
    titles = [item["title"] for item in after.json()["items"]]
    assert titles == ["高等数学"]
    start = datetime.fromisoformat(after.json()["items"][0]["start_at"]).astimezone()
    assert (start.year, start.month, start.day, start.hour, start.minute) == (2026, 12, 20, 9, 0)
    todos = client.get("/api/v1/todos", headers=auth_headers()).json()["items"]
    physics_todo = next(item for item in todos if item["title"] == "大学物理")
    assert physics_todo["due_at"] is None


def test_calendar_choice_is_imported_as_event_not_todo(client: TestClient) -> None:
    body = _upload(client, "期末考试安排.pdf", _pdf(), "application/pdf")
    physics = next(item for item in body["candidates"] if item["title"] == "大学物理")
    assert physics["import_target"] == "todo"
    patched = client.patch(
        f"/api/v1/extracted-events/{physics['id']}",
        headers=auth_headers(),
        json={"import_target": "calendar", "event_date": "2026-12-21", "selected": True},
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["import_target"] == "calendar"
    confirmed = client.post(f"/api/v1/imports/{body['import_id']}/confirm", headers=auth_headers())
    assert confirmed.status_code == 200, confirmed.text
    events = client.get(
        "/api/v1/events",
        headers=auth_headers(),
        params={"start": "2026-12-01T00:00:00Z", "end": "2026-12-31T00:00:00Z", "status": "confirmed"},
    )
    physics_event = next(item for item in events.json()["items"] if item["title"] == "大学物理")
    assert physics_event["all_day"] is True
    start = datetime.fromisoformat(physics_event["start_at"]).astimezone()
    assert (start.year, start.month, start.day) == (2026, 12, 21)
    todos = client.get("/api/v1/todos", headers=auth_headers()).json()["items"]
    assert all(item["title"] != "大学物理" for item in todos)


def test_both_targets_create_an_event_and_a_todo(client: TestClient) -> None:
    body = _upload(client, "期末考试安排.pdf", _pdf(), "application/pdf")
    physics = next(item for item in body["candidates"] if item["title"] == "大学物理")
    patched = client.patch(
        f"/api/v1/extracted-events/{physics['id']}",
        headers=auth_headers(),
        json={"import_target": "both", "event_date": "2026-12-21", "selected": True},
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["import_target"] == "both"
    confirmed = client.post(f"/api/v1/imports/{body['import_id']}/confirm", headers=auth_headers())
    assert confirmed.status_code == 200, confirmed.text
    events = client.get(
        "/api/v1/events",
        headers=auth_headers(),
        params={"start": "2026-12-01T00:00:00Z", "end": "2026-12-31T00:00:00Z", "status": "confirmed"},
    )
    physics_event = next(item for item in events.json()["items"] if item["title"] == "大学物理")
    assert physics_event["all_day"] is True
    todos = client.get("/api/v1/todos", headers=auth_headers()).json()["items"]
    assert [item["title"] for item in todos if item["title"] == "大学物理"] == ["大学物理"]


def test_calendar_choice_without_a_date_is_not_written_as_todo(client: TestClient) -> None:
    body = _upload(client, "期末考试安排.pdf", _pdf(), "application/pdf")
    physics = next(item for item in body["candidates"] if item["title"] == "大学物理")
    patched = client.patch(
        f"/api/v1/extracted-events/{physics['id']}",
        headers=auth_headers(),
        json={"import_target": "calendar", "selected": True},
    )
    assert patched.status_code == 200, patched.text
    confirmed = client.post(f"/api/v1/imports/{body['import_id']}/confirm", headers=auth_headers())
    assert confirmed.status_code == 422
    assert "请先填写日期" in confirmed.json()["error"]["message"]
    events = client.get(
        "/api/v1/events",
        headers=auth_headers(),
        params={"start": "2026-12-01T00:00:00Z", "end": "2026-12-31T00:00:00Z"},
    )
    assert events.json()["items"] == []
    todos = client.get("/api/v1/todos", headers=auth_headers()).json()["items"]
    assert todos == []
    documents = client.get("/api/v1/documents", headers=auth_headers())
    assert documents.json()["items"][0]["import_status"] == "pending"


def test_unchecked_candidate_is_not_imported(client: TestClient) -> None:
    body = _upload(client, "期末考试安排.pdf", _pdf(), "application/pdf")
    math = next(item for item in body["candidates"] if item["title"] == "高等数学")
    patched = client.patch(
        f"/api/v1/extracted-events/{math['id']}",
        headers=auth_headers(),
        json={"selected": False},
    )
    assert patched.status_code == 200, patched.text
    client.post(f"/api/v1/imports/{body['import_id']}/confirm", headers=auth_headers())
    events = client.get(
        "/api/v1/events",
        headers=auth_headers(),
        params={"start": "2026-12-01T00:00:00Z", "end": "2026-12-31T00:00:00Z"},
    )
    assert events.json()["items"] == []


def test_excel_uses_real_cells_and_does_not_invent_a_year(client: TestClient) -> None:
    body = _upload(
        client,
        "考试表.xlsx",
        _xlsx(),
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )
    rows = {item["title"]: item for item in body["candidates"]}
    assert rows["线性代数"]["event_date"] == "2026-12-22"
    assert rows["线性代数"]["start_time"] == "14:00"
    assert rows["线性代数"]["location"] == "理科楼101"
    assert rows["概率论"]["event_date"] is None
    assert rows["概率论"]["date_text"] == "12月23日"
    preview = client.get(f"/api/v1/documents/{body['id']}/file", headers=auth_headers())
    assert preview.status_code == 200
    assert preview.content.startswith(b"PK")


def _pdf_line(*lines: str) -> bytes:
    document = pymupdf.open()
    page = document.new_page()
    for index, text in enumerate(lines):
        page.insert_text(pymupdf.Point(36, 80 + index * 36), text, fontname="china-s", fontsize=11)
    payload = document.tobytes()
    document.close()
    return payload


def test_same_day_course_keeps_its_color_label(client: TestClient) -> None:
    day = datetime(2026, 12, 28, 0, 0).astimezone().astimezone(timezone.utc)
    labeled = client.post(
        "/api/v1/events",
        headers=auth_headers(),
        json={
            "title": "模式识别",
            "event_type": "course",
            "start_at": day.isoformat(),
            "all_day": True,
            "color": "#ff9500",
        },
    )
    assert labeled.status_code == 200, labeled.text
    exam_start = datetime(2026, 12, 28, 13, 0).astimezone().astimezone(timezone.utc)
    exam_end = datetime(2026, 12, 28, 14, 40).astimezone().astimezone(timezone.utc)
    red = client.post(
        "/api/v1/events",
        headers=auth_headers(),
        json={
            "title": "[SAI13002]模式识别",
            "event_type": "exam",
            "start_at": exam_start.isoformat(),
            "end_at": exam_end.isoformat(),
            "color": "#ff3b30",
            "origin": "document",
        },
    )
    assert red.status_code == 200, red.text
    other = client.post(
        "/api/v1/events",
        headers=auth_headers(),
        json={
            "title": "软件工程",
            "event_type": "course",
            "start_at": day.isoformat(),
            "all_day": True,
            "color": "#af52de",
        },
    )
    assert other.status_code == 200, other.text
    body = _upload(
        client,
        "期末考试安排.pdf",
        _pdf_line(
            "2026-12-28 13:00-14:40 [SAI13002]模式识别 地点：A301",
            "2026年12月29日 10:20-12:00 自然语言处理 地点：B202",
        ),
        "application/pdf",
    )
    course = next(item for item in body["candidates"] if "模式识别" in item["title"])
    client.patch(
        f"/api/v1/extracted-events/{course['id']}",
        headers=auth_headers(),
        json={"selected": True, "import_target": "calendar"},
    )
    confirmed = client.post(f"/api/v1/imports/{body['import_id']}/confirm", headers=auth_headers())
    assert confirmed.status_code == 200, confirmed.text
    listed = client.get(
        "/api/v1/events",
        headers=auth_headers(),
        params={"start": "2026-12-28T00:00:00Z", "end": "2026-12-29T00:00:00Z", "status": "confirmed"},
    )
    assert listed.status_code == 200, listed.text
    rows = listed.json()["items"]
    titles = [item["title"] for item in rows]
    assert titles.count("模式识别") == 1
    assert "[SAI13002]模式识别" not in titles
    assert "软件工程" in titles
    kept = next(item for item in rows if item["title"] == "模式识别")
    assert kept["color"] == "#ff9500"
    assert kept["all_day"] is False
    detail = client.get(f"/api/v1/events/{kept['event_id']}", headers=auth_headers())
    assert detail.status_code == 200, detail.text
    assert detail.json()["location"] == "A301"
    assert detail.json()["title"] == "模式识别"
    start = datetime.fromisoformat(kept["start_at"])
    assert start.astimezone().hour == 13
    untouched = next(item for item in rows if item["title"] == "软件工程")
    assert untouched["color"] == "#af52de"
    assert untouched["all_day"] is True
    created = client.get(
        "/api/v1/events",
        headers=auth_headers(),
        params={"start": "2026-12-29T00:00:00Z", "end": "2026-12-30T00:00:00Z", "status": "confirmed"},
    )
    fresh = next(item for item in created.json()["items"] if item["title"] == "自然语言处理")
    assert fresh["color"] in {"#007aff", "#ff9500", "#af52de", "#34c759", "#5ac8fa", "#8e8e93"}
    assert fresh["all_day"] is False


def test_duplicate_exam_is_not_imported_twice(client: TestClient) -> None:
    start = datetime(2026, 12, 20, 9, 0).astimezone().astimezone(timezone.utc)
    end = datetime(2026, 12, 20, 11, 0).astimezone().astimezone(timezone.utc)
    created = client.post(
        "/api/v1/events",
        headers=auth_headers(),
        json={
            "title": "高等数学",
            "event_type": "exam",
            "start_at": start.isoformat(),
            "end_at": end.isoformat(),
        },
    )
    assert created.status_code == 200, created.text
    body = _upload(client, "期末考试安排.pdf", _pdf(), "application/pdf")
    math = next(item for item in body["candidates"] if item["title"] == "高等数学")
    assert math["duplicate_of"] == created.json()["event"]["id"]
    assert math["selected"] is False
    client.patch(
        f"/api/v1/extracted-events/{math['id']}",
        headers=auth_headers(),
        json={"selected": True},
    )
    client.post(f"/api/v1/imports/{body['import_id']}/confirm", headers=auth_headers())
    listed = client.get(
        "/api/v1/events",
        headers=auth_headers(),
        params={"start": "2026-12-20T00:00:00Z", "end": "2026-12-21T00:00:00Z", "status": "confirmed"},
    )
    assert [item["title"] for item in listed.json()["items"]] == ["高等数学"]


def test_replacing_an_import_updates_the_existing_event(client: TestClient) -> None:
    body = _upload(client, "期末考试安排.pdf", _pdf(), "application/pdf")
    first = client.post(f"/api/v1/imports/{body['import_id']}/confirm", headers=auth_headers())
    assert first.status_code == 200, first.text
    math = next(item for item in body["candidates"] if item["title"] == "高等数学")
    patched = client.patch(
        f"/api/v1/extracted-events/{math['id']}",
        headers=auth_headers(),
        json={"title": "高等数学补考", "selected": True},
    )
    assert patched.status_code == 200, patched.text
    replaced = client.post(
        f"/api/v1/imports/{body['import_id']}/confirm?replace=true",
        headers=auth_headers(),
    )
    assert replaced.status_code == 200, replaced.text
    events = client.get(
        "/api/v1/events",
        headers=auth_headers(),
        params={"start": "2026-12-01T00:00:00Z", "end": "2026-12-31T00:00:00Z", "status": "confirmed"},
    )
    titles = [item["title"] for item in events.json()["items"]]
    assert titles.count("高等数学补考") == 1
    assert "高等数学" not in titles


def test_keeping_previous_import_still_adds_a_newly_checked_item(client: TestClient) -> None:
    body = _upload(client, "期末考试安排.pdf", _pdf(), "application/pdf")
    physics = next(item for item in body["candidates"] if item["title"] == "大学物理")
    client.patch(
        f"/api/v1/extracted-events/{physics['id']}",
        headers=auth_headers(),
        json={"selected": False},
    )
    client.post(f"/api/v1/imports/{body['import_id']}/confirm", headers=auth_headers())
    client.patch(
        f"/api/v1/extracted-events/{math_id(body)}",
        headers=auth_headers(),
        json={"title": "不应替换的高等数学"},
    )
    client.patch(
        f"/api/v1/extracted-events/{physics['id']}",
        headers=auth_headers(),
        json={"selected": True, "event_date": "2026-12-21", "import_target": "calendar"},
    )
    kept = client.post(f"/api/v1/imports/{body['import_id']}/confirm?replace=false", headers=auth_headers())
    assert kept.status_code == 200, kept.text
    events = client.get(
        "/api/v1/events",
        headers=auth_headers(),
        params={"start": "2026-12-01T00:00:00Z", "end": "2026-12-31T00:00:00Z", "status": "confirmed"},
    )
    titles = [item["title"] for item in events.json()["items"]]
    assert "高等数学" in titles
    assert "不应替换的高等数学" not in titles
    assert "大学物理" in titles


def test_deleting_a_document_keeps_imported_events_and_todos(client: TestClient, settings: Settings) -> None:
    body = _upload(client, "期末考试安排.pdf", _pdf(), "application/pdf")
    client.post(f"/api/v1/imports/{body['import_id']}/confirm", headers=auth_headers())
    deleted = client.delete(f"/api/v1/documents/{body['id']}", headers=auth_headers())
    assert deleted.status_code == 200, deleted.text
    documents = client.get("/api/v1/documents", headers=auth_headers())
    assert documents.json()["items"] == []
    assert list((settings.data_dir / "uploads").glob("*")) == []
    events = client.get(
        "/api/v1/events",
        headers=auth_headers(),
        params={"start": "2026-12-01T00:00:00Z", "end": "2026-12-31T00:00:00Z", "status": "confirmed"},
    )
    assert any(item["title"] == "高等数学" for item in events.json()["items"])
    todos = client.get("/api/v1/todos", headers=auth_headers())
    assert any(item["title"] == "大学物理" for item in todos.json()["items"])


def math_id(body: dict) -> str:
    return next(item["id"] for item in body["candidates"] if item["title"] == "高等数学")


def test_exam_choice_and_weekly_repeat_are_written_to_the_calendar(client: TestClient) -> None:
    body = _upload(client, "课表.pdf", _pdf(), "application/pdf")
    math = next(item for item in body["candidates"] if item["title"] == "高等数学")
    patched = client.patch(
        f"/api/v1/extracted-events/{math['id']}",
        headers=auth_headers(),
        json={"event_type": "exam", "recurrence_rule": "FREQ=WEEKLY", "selected": True, "import_target": "calendar"},
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["event_type"] == "exam"
    assert patched.json()["recurrence_rule"] == "FREQ=WEEKLY"
    confirmed = client.post(f"/api/v1/imports/{body['import_id']}/confirm", headers=auth_headers())
    assert confirmed.status_code == 200, confirmed.text
    events = client.get(
        "/api/v1/events",
        headers=auth_headers(),
        params={"start": "2026-12-01T00:00:00Z", "end": "2026-12-31T00:00:00Z", "status": "confirmed"},
    )
    saved = next(item for item in events.json()["items"] if item["title"] == "高等数学")
    assert saved["event_type"] == "exam"
    assert saved["recurrence_rule"] == "FREQ=WEEKLY"


def test_corrupt_pdf_is_stored_as_failed(client: TestClient) -> None:
    body = _upload(client, "损坏的考试.pdf", b"%PDF-1.4\nthis is not a pdf", "application/pdf")
    assert body["status"] == "failed"
    assert body["error_message"]
    assert body["candidates"] == []


def test_unsupported_file_is_rejected(client: TestClient) -> None:
    response = client.post(
        "/api/v1/documents",
        headers=auth_headers(),
        files={"file": ("notes.txt", b"hello", "text/plain")},
    )
    assert response.status_code == 422


def test_oversize_file_is_rejected(tmp_path) -> None:
    settings = Settings(token="test-token", data_dir=tmp_path, host="127.0.0.1", max_upload_bytes=16)
    with TestClient(create_app(settings)) as client:
        response = client.post(
            "/api/v1/documents",
            headers=auth_headers(),
            files={"file": ("考试.pdf", b"%PDF-1.4\n" + b"x" * 32, "application/pdf")},
        )
    assert response.status_code == 413


def test_chat_screenshot_keeps_a_relative_day_and_asks_about_an_ambiguous_clock() -> None:
    source = "\n".join(
        [
            "2026-12-15 19:52",
            "我们班最终期末学业辅导的宣讲科目是计算机系统导论，计划在下周举行",
            "2026-12-15 19:53",
            "时间好像是下周一",
            "2026-12-15 19:54",
            "8到10",
        ]
    )
    content = json.dumps(
        {
            "candidates": [
                {
                    "title": "计算机系统导论学业辅导宣讲",
                    "date": "2026-12-15",
                    "start_time": "08:00",
                    "end_time": "10:00",
                    "location": "教学楼",
                }
            ]
        }
    )
    drafts = candidates_from_model_text(source, content, "course")
    assert len(drafts) == 1
    draft = drafts[0]
    assert draft.event_date == date(2026, 12, 21)
    assert draft.date_text == "下周一"
    assert draft.start_time is None
    assert draft.end_time is None
    assert draft.location is None
    assert draft.time_question is not None
    assert "上午" in draft.time_question
    assert "晚上" in draft.time_question
    assert draft.ambiguous_clock == (8, 0, 10, 0)


def test_notice_text_is_one_event_when_the_model_returns_nothing() -> None:
    source = "\n".join(
        [
            "香椿芽儿",
            "2026-12-15 19:52",
            "我们班最终期未学业辅导的宣讲科目是计算机系统导论，计划在下周举行，",
            "现在发起投票，同学们可以选择自己适合的时间（尽量多投）",
            "时间好像是下周一",
            "2026-12-15 19:53",
            "8到10",
            "2026-12-15 19:54",
        ]
    )
    drafts = summarize_transcript(source, "course")
    assert len(drafts) == 1
    assert drafts[0].title == "计算机系统导论学业辅导宣讲"
    assert drafts[0].event_date == date(2026, 12, 21)
    assert drafts[0].start_time is None
    assert drafts[0].location is None
    assert drafts[0].time_question is not None
    fenced = "```json\n" + json.dumps(
        {"candidates": [{"title": "计算机系统导论", "date": None, "start_time": None, "end_time": None, "location": None}]}
    ) + "\n```"
    parsed = candidates_from_model_text(source, fenced, "course")
    assert parsed[0].title == "计算机系统导论"
    assert parsed[0].event_date == date(2026, 12, 21)


def test_upload_summarizes_the_notice_when_the_model_fails(client: TestClient, monkeypatch) -> None:
    saved = client.patch(
        "/api/v1/settings",
        headers=auth_headers(),
        json={"recognition": {"mode": "local", "base_url": "https://example.com/v1", "model": "demo"}},
    )
    assert saved.status_code == 200, saved.text
    keyed = client.put("/api/v1/model-key", headers=auth_headers(), json={"api_key": "sk-test-should-not-leak"})
    assert keyed.status_code == 200, keyed.text
    source = "\n".join(
        [
            "2026-12-15 19:52",
            "我们班最终期未学业辅导的宣讲科目是计算机系统导论，计划在下周举行，",
            "时间好像是下周一",
            "8到10",
        ]
    )
    junk = CandidateDraft(
        title="8到10",
        event_type="course",
        event_date=None,
        start_time=None,
        end_time=None,
        location=None,
        exam_kind=None,
        date_text=None,
    )

    def fake_extract(*_args, **_kwargs):
        return "ocr", [junk], "候选来自本地 OCR，请对照原图核对。", source

    def fail(*_args, **_kwargs):
        from app.ai.provider import ProviderError

        raise ProviderError("模型返回 400")

    monkeypatch.setattr("app.files.service.extract_document", fake_extract)
    monkeypatch.setattr("app.files.service.recognize_multimodal", fail)
    uploaded = client.post(
        "/api/v1/documents",
        headers=auth_headers(),
        data={"engine": "multimodal"},
        files={"file": ("辅导通知.pdf", _pdf(), "application/pdf")},
    )
    assert uploaded.status_code == 200, uploaded.text
    body = uploaded.json()
    assert len(body["candidates"]) == 1
    assert body["candidates"][0]["title"] == "计算机系统导论学业辅导宣讲"
    assert body["candidates"][0]["event_date"] == "2026-12-21"
    assert body["candidates"][0]["start_time"] is None
    assert "已按原文整理成一条待选" in (body["warning"] or "")
    assert "秘书已在对话里提问" in (body["warning"] or "")


def test_explicit_evening_range_is_not_a_question() -> None:
    source = "计算机系统导论学业辅导 晚上8到10"
    content = json.dumps(
        {"candidates": [{"title": "计算机系统导论学业辅导", "date": None, "start_time": "20:00", "end_time": "22:00", "location": None}]}
    )
    drafts = candidates_from_model_text(source, content, "course")
    assert drafts[0].start_time == "20:00"
    assert drafts[0].end_time == "22:00"
    assert drafts[0].time_question is None
    assert drafts[0].event_date is None


def test_model_output_cannot_add_a_date_that_is_not_in_the_source() -> None:
    source = "2026年12月20日 09:00-11:00 高等数学 地点：A301"
    content = json.dumps(
        {
            "candidates": [
                {
                    "title": "高等数学",
                    "date": "2026-12-20",
                    "start_time": "09:00",
                    "end_time": "11:00",
                    "location": "A301",
                },
                {"title": "虚构考试", "date": "2099-01-01", "start_time": "08:00", "end_time": "09:00"},
            ]
        }
    )
    drafts = candidates_from_model_text(source, content, "exam")
    dates = [draft.event_date for draft in drafts]
    assert date(2026, 12, 20) in dates
    assert all(item != date(2099, 1, 1) for item in dates)


def test_multimodal_upload_uses_the_secretary_model_when_mode_is_local(client: TestClient, monkeypatch) -> None:
    saved = client.patch(
        "/api/v1/settings",
        headers=auth_headers(),
        json={"recognition": {"mode": "local", "base_url": "https://example.com/v1", "model": "demo"}},
    )
    assert saved.status_code == 200, saved.text
    keyed = client.put("/api/v1/model-key", headers=auth_headers(), json={"api_key": "sk-test-should-not-leak"})
    assert keyed.status_code == 200, keyed.text
    seen: dict[str, str] = {}

    def fake(_source: str, _event_type: str, base_url: str, model: str, key: str) -> list:
        seen["base_url"] = base_url
        seen["model"] = model
        seen["key"] = key
        return []

    monkeypatch.setattr("app.files.service.recognize_multimodal", fake)
    response = client.post(
        "/api/v1/documents",
        headers=auth_headers(),
        data={"engine": "multimodal"},
        files={"file": ("期末考试安排.pdf", _pdf(), "application/pdf")},
    )
    assert response.status_code == 200, response.text
    assert seen == {"base_url": "https://example.com/v1", "model": "demo", "key": "sk-test-should-not-leak"}
    assert "sk-test-should-not-leak" not in response.text


def test_ambiguous_clock_is_asked_in_the_secretary_and_filled_after_the_answer(
    client: TestClient, monkeypatch
) -> None:
    saved = client.patch(
        "/api/v1/settings",
        headers=auth_headers(),
        json={"recognition": {"mode": "local", "base_url": "https://example.com/v1", "model": "demo"}},
    )
    assert saved.status_code == 200, saved.text
    keyed = client.put("/api/v1/model-key", headers=auth_headers(), json={"api_key": "sk-test-should-not-leak"})
    assert keyed.status_code == 200, keyed.text
    source = "\n".join(["2026-12-15 19:52", "计算机系统导论学业辅导", "时间好像是下周一", "8到10"])

    content = json.dumps(
        {
            "candidates": [
                {
                    "title": "计算机系统导论学业辅导",
                    "date": None,
                    "start_time": "08:00",
                    "end_time": "10:00",
                    "location": None,
                }
            ]
        }
    )
    monkeypatch.setattr(
        "app.files.service.recognize_multimodal",
        lambda _source, event_type, _base_url, _model, _key: candidates_from_model_text(source, content, event_type),
    )
    uploaded = client.post(
        "/api/v1/documents",
        headers=auth_headers(),
        data={"engine": "multimodal"},
        files={"file": ("辅导通知.pdf", _pdf(), "application/pdf")},
    )
    assert uploaded.status_code == 200, uploaded.text
    body = uploaded.json()
    assert body["candidates"][0]["event_date"] == "2026-12-21"
    assert body["candidates"][0]["start_time"] is None
    assert "秘书已在对话里提问" in (body["warning"] or "")
    conversations = client.get("/api/v1/conversations", headers=auth_headers())
    assert conversations.status_code == 200, conversations.text
    conversation_id = conversations.json()["items"][0]["id"]
    messages = client.get(f"/api/v1/conversations/{conversation_id}/messages", headers=auth_headers())
    assert "上午" in messages.text and "晚上" in messages.text

    def fail(*_args, **_kwargs):
        raise AssertionError("ambiguous time should be answered without the model")

    monkeypatch.setattr("app.ai.assistant.chat_completion", fail)
    reply = client.post(
        f"/api/v1/conversations/{conversation_id}/messages",
        headers=auth_headers(),
        json={"content": "晚上"},
    )
    assert reply.status_code == 200, reply.text
    assert "20:00" in reply.json()["answer"]
    assert "22:00" in reply.json()["answer"]
    listed = client.get("/api/v1/documents", headers=auth_headers())
    candidate = listed.json()["items"][0]["candidates"][0]
    assert candidate["start_time"] == "20:00"
    assert candidate["end_time"] == "22:00"
    assert candidate["event_date"] == "2026-12-21"


def test_multimodal_upload_is_rejected_until_it_is_configured(client: TestClient) -> None:
    response = client.post(
        "/api/v1/documents",
        headers=auth_headers(),
        data={"engine": "multimodal"},
        files={"file": ("期末考试安排.pdf", _pdf(), "application/pdf")},
    )
    assert response.status_code == 422
    listed = client.get("/api/v1/documents", headers=auth_headers())
    assert listed.json()["items"] == []


def test_academic_connector_collects_no_credentials(client: TestClient) -> None:
    response = client.get("/api/v1/academic-system", headers=auth_headers())
    assert response.status_code == 200
    assert response.json()["status"] == "unavailable"
    assert "密码" in response.json()["message"]
    assert "不会收集" in response.json()["message"]


@pytest.mark.skipif(sys.platform != "darwin", reason="图片 OCR 使用 macOS Vision")
@pytest.mark.skipif(not Path("/Library/Fonts/Arial Unicode.ttf").is_file(), reason="缺少合成截图用的系统字体")
def test_screenshot_ocr_does_not_invent_a_year(client: TestClient) -> None:
    image = Image.new("RGB", (1600, 180), "white")
    draw = ImageDraw.Draw(image)
    font = ImageFont.truetype("/Library/Fonts/Arial Unicode.ttf", 42)
    draw.text((24, 60), "2026年12月20日 09:00-11:00 高等数学 期末考试 地点：A301", fill="black", font=font)
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    body = _upload(client, "考试截图.png", buffer.getvalue(), "image/png")
    assert body["status"] == "extracted"
    assert body["extractor"] == "ocr"
    math = next(item for item in body["candidates"] if "数学" in item["title"])
    assert math["event_date"] == "2026-12-20"
    assert math["start_time"] == "09:00"
    assert math["end_time"] == "11:00"
    assert math["location"] == "A301"
    for item in body["candidates"]:
        if item["event_date"] is not None:
            assert item["event_date"] == "2026-12-20"


def _exam_screenshot(path: Path) -> None:
    text = "2026年12月20日 09:00-11:00 高等数学 期末考试 地点：A301"
    font_path = Path("/Library/Fonts/Arial Unicode.ttf")
    if font_path.is_file():
        image = Image.new("RGB", (1800, 220), "white")
        draw = ImageDraw.Draw(image)
        draw.text((30, 80), text, fill="black", font=ImageFont.truetype(str(font_path), 48))
        image.save(path)
        return
    document = pymupdf.open()
    page = document.new_page(width=2000, height=300)
    page.insert_text((60, 160), text, fontname="china-s", fontsize=48)
    document[-1].get_pixmap(dpi=200).save(path)
    document.close()


def test_small_model_reads_an_exam_screenshot(tmp_path: Path) -> None:
    image = tmp_path / "exam.png"
    _exam_screenshot(image)
    cells = onnx_cells(image)
    transcript = "".join(cell[0] for cell in cells)
    assert "高等数学" in transcript
    assert "A301" in transcript
    drafts = _drafts_from_ocr(cells, "exam")
    math = next(item for item in drafts if "数学" in item.title)
    assert math.event_date == date(2026, 12, 20)
    assert math.start_time == "09:00"
    assert math.end_time == "11:00"
    assert math.location == "A301"
