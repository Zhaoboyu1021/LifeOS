from __future__ import annotations

import time
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, func, select, text

from app.config import Settings
from app.main import create_app
from app.models import Notification, Reminder
from tests.conftest import auth_headers


def _notify_count(client: TestClient) -> int:
    response = client.get("/api/v1/notifications", headers=auth_headers())
    assert response.status_code == 200, response.text
    return len(response.json()["items"])


def test_the_same_reminder_is_delivered_once_across_runs_and_restart(settings: Settings) -> None:
    start = datetime.now(timezone.utc) - timedelta(minutes=10)
    with TestClient(create_app(settings)) as client:
        created = client.post(
            "/api/v1/events",
            headers=auth_headers(),
            json={
                "title": "即将开始的课",
                "event_type": "course",
                "start_at": start.isoformat(),
                "end_at": (start + timedelta(hours=1)).isoformat(),
                "reminder_minutes": 0,
            },
        )
        assert created.status_code == 200, created.text
        first = client.post("/api/v1/jobs/scan_due/run", headers=auth_headers())
        assert first.status_code == 200
        assert _notify_count(client) == 1
        second = client.post("/api/v1/jobs/scan_due/run", headers=auth_headers())
        assert second.status_code == 200
        assert _notify_count(client) == 1

    with TestClient(create_app(settings)) as restarted:
        restarted.post("/api/v1/jobs/scan_due/run", headers=auth_headers())
        assert _notify_count(restarted) == 1


def test_missed_recurring_reminders_collapse_to_one_notification(client: TestClient) -> None:
    start = datetime.now(timezone.utc) - timedelta(days=3)
    created = client.post(
        "/api/v1/events",
        headers=auth_headers(),
        json={
            "title": "每日站会",
            "event_type": "personal",
            "start_at": start.isoformat(),
            "end_at": (start + timedelta(minutes=30)).isoformat(),
            "recurrence_rule": "FREQ=DAILY",
            "reminder_minutes": 0,
        },
    )
    assert created.status_code == 200, created.text
    client.post("/api/v1/jobs/scan_due/run", headers=auth_headers())
    client.post("/api/v1/jobs/scan_due/run", headers=auth_headers())
    assert _notify_count(client) == 1


def test_completed_todo_does_not_notify(client: TestClient) -> None:
    due = datetime.now(timezone.utc) - timedelta(minutes=5)
    created = client.post(
        "/api/v1/todos",
        headers=auth_headers(),
        json={"title": "交作业", "due_at": due.isoformat()},
    )
    todo_id = created.json()["id"]
    client.post(f"/api/v1/todos/{todo_id}/complete", headers=auth_headers())
    client.post("/api/v1/jobs/scan_due/run", headers=auth_headers())
    assert _notify_count(client) == 0


def test_open_todo_notifies_once(client: TestClient) -> None:
    due = datetime.now(timezone.utc) - timedelta(minutes=5)
    client.post("/api/v1/todos", headers=auth_headers(), json={"title": "还书", "due_at": due.isoformat()})
    client.post("/api/v1/jobs/scan_due/run", headers=auth_headers())
    client.post("/api/v1/jobs/scan_due/run", headers=auth_headers())
    assert _notify_count(client) == 1


def test_scheduler_job_is_stored_in_sqlite(client: TestClient, settings: Settings) -> None:
    engine = create_engine(settings.database_url)
    with engine.connect() as connection:
        rows = connection.execute(text("select id from apscheduler_jobs")).fetchall()
    engine.dispose()
    assert {row[0] for row in rows} == {"scan_due", "fetch_sources", "daily_briefing"}
    jobs = client.get("/api/v1/jobs", headers=auth_headers())
    assert {item["id"] for item in jobs.json()["items"]} == {"scan_due", "fetch_sources", "daily_briefing"}


def test_stopped_scheduler_does_not_create_notifications(settings: Settings) -> None:
    app = create_app(settings)
    with TestClient(app) as client:
        scheduler = client.app.state.scheduler
        assert scheduler.running
        assert client.get("/health").json()["status"] == "ok"
    assert scheduler.running is False

    from app.db.base import make_engine, make_session_factory

    engine = make_engine(settings)
    factory = make_session_factory(engine)
    db = factory()
    past = datetime.now(timezone.utc) - timedelta(minutes=5)
    db.add(
        Reminder(
            id="manual-reminder",
            profile_id=None,
            target_type="todo",
            target_id="missing-todo",
            fire_at=past,
            status="pending",
            dedup_key="manual-reminder",
        )
    )
    db.commit()
    db.close()
    time.sleep(0.4)
    db = factory()
    pending = db.get(Reminder, "manual-reminder")
    notes = db.scalar(select(func.count()).select_from(Notification))
    db.close()
    engine.dispose()
    assert pending is not None
    assert pending.status == "pending"
    assert notes == 0
