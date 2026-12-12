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


def test_due_soon_omits_deadlines_that_already_passed(client) -> None:
    headers = auth_headers()
    past = datetime.now().astimezone() - timedelta(hours=2)
    future = datetime.now().astimezone() + timedelta(days=1)
    created_todo = client.post(
        "/api/v1/todos",
        headers=headers,
        json={"title": "模式识别", "due_at": past.isoformat()},
    )
    assert created_todo.status_code == 200, created_todo.text
    created_future = client.post(
        "/api/v1/todos",
        headers=headers,
        json={"title": "还没到的作业", "due_at": future.isoformat()},
    )
    assert created_future.status_code == 200, created_future.text
    created_event = client.post(
        "/api/v1/events",
        headers=headers,
        json={
            "title": "已经开始的考试",
            "event_type": "exam",
            "start_at": past.isoformat(),
            "end_at": (past + timedelta(hours=1)).isoformat(),
        },
    )
    assert created_event.status_code == 200, created_event.text

    titles = [item["title"] for item in client.get("/api/v1/dashboard/today", headers=headers).json()["due_soon"]]
    assert "模式识别" not in titles
    assert "已经开始的考试" not in titles
    assert "还没到的作业" in titles


def test_nearest_courses_and_exams_are_the_next_three(client) -> None:
    headers = auth_headers()
    base = datetime.now().astimezone() + timedelta(hours=3)
    for index, title in enumerate(["第一次", "第二次", "第三次", "第四次"]):
        start = base + timedelta(days=index)
        created = client.post(
            "/api/v1/events",
            headers=headers,
            json={
                "title": title,
                "event_type": "exam" if index % 2 else "course",
                "start_at": start.isoformat(),
                "end_at": (start + timedelta(hours=1)).isoformat(),
            },
        )
        assert created.status_code == 200, created.text
    past = datetime.now().astimezone() - timedelta(hours=4)
    client.post(
        "/api/v1/events",
        headers=headers,
        json={
            "title": "已经结束",
            "event_type": "exam",
            "start_at": past.isoformat(),
            "end_at": (past + timedelta(hours=1)).isoformat(),
        },
    )
    client.post(
        "/api/v1/events",
        headers=headers,
        json={
            "title": "个人事务",
            "event_type": "personal",
            "start_at": base.isoformat(),
            "end_at": (base + timedelta(hours=1)).isoformat(),
        },
    )
    titles = [item["title"] for item in client.get("/api/v1/dashboard/today", headers=headers).json()["courses_and_exams"]]
    assert titles == ["第一次", "第二次", "第三次"]


def test_today_courses_include_weekly_courses_and_exams(client) -> None:
    headers = auth_headers()
    now = datetime.now().astimezone() + timedelta(hours=2)
    weekly = client.post(
        "/api/v1/events",
        headers=headers,
        json={
            "title": "每周高数",
            "event_type": "course",
            "start_at": (now - timedelta(weeks=1)).isoformat(),
            "end_at": (now - timedelta(weeks=1) + timedelta(hours=2)).isoformat(),
            "recurrence_rule": "FREQ=WEEKLY",
        },
    )
    assert weekly.status_code == 200, weekly.text
    exam = client.post(
        "/api/v1/events",
        headers=headers,
        json={
            "title": "今天的考试",
            "event_type": "exam",
            "start_at": now.isoformat(),
            "end_at": (now + timedelta(hours=2)).isoformat(),
        },
    )
    assert exam.status_code == 200, exam.text
    personal = client.post(
        "/api/v1/events",
        headers=headers,
        json={
            "title": "个人事务",
            "event_type": "personal",
            "start_at": now.isoformat(),
            "end_at": (now + timedelta(hours=1)).isoformat(),
        },
    )
    assert personal.status_code == 200, personal.text
    titles = [item["title"] for item in client.get("/api/v1/dashboard/today", headers=headers).json()["courses_and_exams"]]
    assert "每周高数" in titles
    assert "今天的考试" in titles
    assert "个人事务" not in titles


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
