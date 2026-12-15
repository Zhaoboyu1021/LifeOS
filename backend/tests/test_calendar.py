from __future__ import annotations

import subprocess
import sys
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.models import CalendarEvent
from app.system_calendar import CALENDAR_SCRIPT, CalendarSync, SystemCalendarError, encode_records, local_parts, use_writer
from tests.conftest import auth_headers


def _event(client: TestClient, **overrides: object) -> dict:
    body: dict[str, object] = {
        "title": "高数",
        "event_type": "course",
        "start_at": "2026-12-09T01:00:00Z",
        "end_at": "2026-12-09T02:00:00Z",
    }
    body.update(overrides)
    response = client.post("/api/v1/events", headers=auth_headers(), json=body)
    assert response.status_code == 200, response.text
    return response.json()


def test_event_is_stored_in_sqlite_and_survives_restart(settings: Settings) -> None:
    with TestClient(create_app(settings)) as client:
        created = _event(client, title="线性代数", notes="教材第三章")
        event_id = created["event"]["id"]
        session = client.app.state.session_factory()
        row = session.get(CalendarEvent, event_id)
        assert row is not None
        assert row.title == "线性代数"
        session.close()

    with TestClient(create_app(settings)) as restarted:
        again = restarted.get(f"/api/v1/events/{event_id}", headers=auth_headers())
        assert again.status_code == 200
        assert again.json()["title"] == "线性代数"
        assert again.json()["notes"] == "教材第三章"


def test_cross_day_event_appears_on_both_days(client: TestClient) -> None:
    _event(
        client,
        title="跨天实验",
        event_type="research",
        start_at="2026-12-09T22:00:00Z",
        end_at="2026-12-10T02:00:00Z",
    )
    headers = auth_headers()
    first = client.get(
        "/api/v1/events",
        headers=headers,
        params={"start": "2026-12-09T00:00:00Z", "end": "2026-12-10T00:00:00Z", "status": "confirmed"},
    )
    second = client.get(
        "/api/v1/events",
        headers=headers,
        params={"start": "2026-12-10T00:00:00Z", "end": "2026-12-11T00:00:00Z", "status": "confirmed"},
    )
    later = client.get(
        "/api/v1/events",
        headers=headers,
        params={"start": "2026-12-11T00:00:00Z", "end": "2026-12-12T00:00:00Z", "status": "confirmed"},
    )
    assert first.status_code == 200
    assert [item["title"] for item in first.json()["items"]] == ["跨天实验"]
    assert [item["title"] for item in second.json()["items"]] == ["跨天实验"]
    assert later.json()["items"] == []


def test_weekly_event_repeats_on_the_same_weekday(client: TestClient) -> None:
    _event(
        client,
        title="周会",
        event_type="personal",
        start_at="2026-12-02T09:00:00Z",
        end_at="2026-12-02T10:00:00Z",
        recurrence_rule="FREQ=WEEKLY",
    )
    headers = auth_headers()
    same_weekday = client.get(
        "/api/v1/events",
        headers=headers,
        params={"start": "2026-12-16T00:00:00Z", "end": "2026-12-17T00:00:00Z"},
    )
    other_day = client.get(
        "/api/v1/events",
        headers=headers,
        params={"start": "2026-12-10T00:00:00Z", "end": "2026-12-11T00:00:00Z"},
    )
    assert same_weekday.json()["items"][0]["start_at"].startswith("2026-12-16T09:00:00")
    assert other_day.json()["items"] == []


def test_confirmed_overlap_is_reported_and_pending_is_not(client: TestClient) -> None:
    _event(client, title="已确认考试", event_type="exam", start_at="2026-12-09T10:00:00Z", end_at="2026-12-09T12:00:00Z")
    _event(
        client,
        title="待确认考试",
        event_type="exam",
        status="pending",
        start_at="2026-12-09T10:30:00Z",
        end_at="2026-12-09T11:30:00Z",
    )
    created = _event(
        client,
        title="新的讨论",
        event_type="personal",
        start_at="2026-12-09T11:00:00Z",
        end_at="2026-12-09T13:00:00Z",
    )
    titles = [item["title"] for item in created["conflicts"]]
    assert titles == ["已确认考试"]
    listed = client.get(
        "/api/v1/events",
        headers=auth_headers(),
        params={"start": "2026-12-09T00:00:00Z", "end": "2026-12-10T00:00:00Z", "status": "confirmed"},
    )
    confirmed_titles = [item["title"] for item in listed.json()["items"]]
    assert "待确认考试" not in confirmed_titles
    assert "新的讨论" in confirmed_titles


def test_confirming_a_pending_event_puts_it_on_the_calendar(client: TestClient) -> None:
    created = _event(
        client,
        title="候选讲座",
        event_type="personal",
        status="pending",
        origin="information",
        start_at="2026-12-12T08:00:00Z",
        end_at="2026-12-12T09:00:00Z",
    )
    event_id = created["event"]["id"]
    hidden = client.get(
        "/api/v1/events",
        headers=auth_headers(),
        params={"start": "2026-12-12T00:00:00Z", "end": "2026-12-13T00:00:00Z", "status": "confirmed"},
    )
    assert hidden.json()["items"] == []
    confirmed = client.post(f"/api/v1/events/{event_id}/confirm", headers=auth_headers())
    assert confirmed.status_code == 200
    assert confirmed.json()["event"]["status"] == "confirmed"
    visible = client.get(
        "/api/v1/events",
        headers=auth_headers(),
        params={"start": "2026-12-12T00:00:00Z", "end": "2026-12-13T00:00:00Z", "status": "confirmed"},
    )
    assert [item["title"] for item in visible.json()["items"]] == ["候选讲座"]


def test_finished_overnight_exam_is_not_listed_as_a_nearest_course(client: TestClient) -> None:
    local_now = datetime.now().astimezone()
    end = local_now - timedelta(hours=1)
    start = end - timedelta(hours=2)
    response = client.post(
        "/api/v1/events",
        headers=auth_headers(),
        json={
            "title": "夜里的考试",
            "event_type": "exam",
            "start_at": start.astimezone(timezone.utc).isoformat(),
            "end_at": end.astimezone(timezone.utc).isoformat(),
        },
    )
    assert response.status_code == 200, response.text
    today = client.get("/api/v1/dashboard/today", headers=auth_headers())
    titles = [item["title"] for item in today.json()["courses_and_exams"]]
    assert "夜里的考试" not in titles


class _MemoryCalendar:
    def __init__(self) -> None:
        self.events: dict[str, CalendarSync] = {}
        self.removed = False
        self.fail = False

    def upsert(self, record: CalendarSync) -> None:
        self._check()
        self.removed = False
        self.events[record.event_id] = record

    def delete(self, event_id: str) -> None:
        self._check()
        self.events.pop(event_id, None)

    def remove_all(self) -> None:
        self._check()
        self.events.clear()
        self.removed = True

    def replace(self, records: list[CalendarSync]) -> None:
        self._check()
        self.removed = False
        self.events = {record.event_id: record for record in records}

    def _check(self) -> None:
        if self.fail:
            raise SystemCalendarError("没有写进系统日历。")


def test_system_calendar_syncs_confirmed_events_and_can_be_turned_off(client: TestClient) -> None:
    memory = _MemoryCalendar()
    use_writer(memory)
    created = _event(client, title="线性代数")
    pending = _event(
        client,
        title="待确认讨论",
        event_type="personal",
        status="pending",
        start_at="2026-12-10T01:00:00Z",
        end_at="2026-12-10T02:00:00Z",
    )
    assert memory.events == {}
    enabled = client.patch("/api/v1/settings", headers=auth_headers(), json={"system_calendar": True})
    assert enabled.status_code == 200, enabled.text
    assert enabled.json()["system_calendar"] is True
    assert enabled.json()["system_calendar_error"] is None
    assert set(memory.events) == {created["event"]["id"]}
    event = created["event"]
    changed = client.patch(
        f"/api/v1/events/{event['id']}",
        headers=auth_headers(),
        json={
            "title": "线性代数补课",
            "event_type": event["event_type"],
            "start_at": event["start_at"],
            "end_at": event["end_at"],
            "status": "confirmed",
        },
    )
    assert changed.status_code == 200, changed.text
    assert changed.json()["sync_error"] is None
    assert memory.events[event["id"]].title == "线性代数补课"
    removed = client.delete(f"/api/v1/events/{event['id']}", headers=auth_headers())
    assert removed.status_code == 200, removed.text
    assert removed.json()["sync_error"] is None
    assert event["id"] not in memory.events
    confirmed = client.post(f"/api/v1/events/{pending['event']['id']}/confirm", headers=auth_headers())
    assert confirmed.status_code == 200, confirmed.text
    assert pending["event"]["id"] in memory.events
    held = _event(
        client,
        title="还没确认",
        status="pending",
        start_at="2026-12-11T01:00:00Z",
        end_at="2026-12-11T02:00:00Z",
    )
    assert held["event"]["id"] not in memory.events
    disabled = client.patch("/api/v1/settings", headers=auth_headers(), json={"system_calendar": False})
    assert disabled.status_code == 200, disabled.text
    assert disabled.json()["system_calendar"] is False
    assert memory.removed is True
    assert memory.events == {}


def test_system_calendar_stays_off_when_the_write_fails(client: TestClient) -> None:
    memory = _MemoryCalendar()
    memory.fail = True
    use_writer(memory)
    _event(client, title="高数")
    saved = client.patch("/api/v1/settings", headers=auth_headers(), json={"system_calendar": True})
    assert saved.status_code == 422
    assert saved.json()["error"]["message"] == "没有写进系统日历。"
    current = client.get("/api/v1/settings", headers=auth_headers())
    assert current.json()["system_calendar"] is False


def test_calendar_payload_keeps_titles_out_of_the_script() -> None:
    start = datetime(2026, 12, 14, 1, 0, tzinfo=timezone.utc)
    record = CalendarSync(
        event_id="abc",
        title="线性\n代数",
        start=start,
        end=start + timedelta(hours=1),
        all_day=False,
        location="一教",
        notes="",
        recurrence_rule="FREQ=WEEKLY",
        reminder_minutes=15,
    )
    payload = encode_records([record])
    assert "线性 代数" in payload
    assert "\n" not in payload
    assert "线性" not in CALENDAR_SCRIPT
    year, month, day, hour, minute = local_parts(start)
    assert payload.split("\t")[4:9] == [str(year), str(month), str(day), str(hour), str(minute)]


def test_calendar_script_compiles(tmp_path) -> None:
    if sys.platform != "darwin":
        return
    script = tmp_path / "sync.applescript"
    script.write_text(CALENDAR_SCRIPT, encoding="utf-8")
    compiled = tmp_path / "sync.scpt"
    result = subprocess.run(["osacompile", "-o", str(compiled), str(script)], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
