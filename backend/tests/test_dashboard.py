from __future__ import annotations

from datetime import datetime, timedelta, timezone
from uuid import uuid4

from app.models import CalendarEvent
from tests.conftest import auth_headers


def test_today_is_empty_when_the_database_has_no_rows(client) -> None:
    response = client.get("/api/v1/dashboard/today", headers=auth_headers())
    assert response.status_code == 200
    body = response.json()
    assert body["courses_and_exams"] == []
    assert body["todos"] == []
    assert body["due_soon"] == []
    assert body["new_information"] == []
    assert body["upcoming_events"] == []
    assert body["briefing"] is None


def test_pending_events_are_not_counted_as_today(client) -> None:
    headers = auth_headers()
    client.post("/api/v1/profile/identity", headers=headers, json={"identity_type": "student"})
    profile_id = client.get("/api/v1/profile", headers=headers).json()["id"]
    start = datetime.now(timezone.utc)
    session = client.app.state.session_factory()
    session.add(
        CalendarEvent(
            id=str(uuid4()),
            profile_id=profile_id,
            event_type="exam",
            title="未确认的考试",
            start_at=start,
            end_at=start + timedelta(hours=2),
            status="pending",
        )
    )
    session.commit()
    session.close()

    body = client.get("/api/v1/dashboard/today", headers=headers).json()
    assert body["courses_and_exams"] == []
    assert body["upcoming_events"] == []
