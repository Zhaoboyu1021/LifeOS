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
from app.files.multimodal import candidates_from_model_text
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
