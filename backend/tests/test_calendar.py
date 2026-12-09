from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.models import CalendarEvent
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


def test_cross_day_exam_is_included_on_the_local_day_it_overlaps(client: TestClient) -> None:
    local_now = datetime.now().astimezone()
    start = (local_now - timedelta(days=1)).replace(hour=23, minute=0, second=0, microsecond=0)
    end = local_now.replace(hour=1, minute=0, second=0, microsecond=0)
    if end <= start:
        end = start + timedelta(hours=2)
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
    assert "夜里的考试" in titles
