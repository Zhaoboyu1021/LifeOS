from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.models import TodoItem
from tests.conftest import auth_headers


def test_todo_subtasks_persist_and_parent_delete_removes_children(settings: Settings) -> None:
    headers = auth_headers()
    with TestClient(create_app(settings)) as client:
        parent = client.post(
            "/api/v1/todos",
            headers=headers,
            json={"title": "课程项目", "priority": "high", "category": "课程", "due_at": "2026-12-20T10:00:00Z"},
        )
        assert parent.status_code == 200, parent.text
        parent_id = parent.json()["id"]
        child = client.post(
            "/api/v1/todos",
            headers=headers,
            json={"title": "写实验报告", "parent_id": parent_id, "priority": "medium"},
        )
        assert child.status_code == 200, child.text
        child_id = child.json()["id"]
        session = client.app.state.session_factory()
        assert session.get(TodoItem, parent_id) is not None
        session.close()

    with TestClient(create_app(settings)) as restarted:
        listed = restarted.get("/api/v1/todos", headers=headers)
        ids = {item["id"] for item in listed.json()["items"]}
        assert parent_id in ids
        assert child_id in ids
        done = restarted.post(f"/api/v1/todos/{child_id}/complete", headers=headers)
        assert done.json()["status"] == "done"
        assert done.json()["completed_at"] is not None
        removed = restarted.delete(f"/api/v1/todos/{parent_id}", headers=headers)
        assert removed.json()["status"] == "deleted"
        remaining = restarted.get("/api/v1/todos", headers=headers)
        assert remaining.json()["items"] == []


def test_weekly_todo_moves_its_due_date_forward_when_completed(client: TestClient) -> None:
    headers = auth_headers()
    due = datetime(2026, 12, 10, 1, 0, tzinfo=timezone.utc)
    created = client.post(
        "/api/v1/todos",
        headers=headers,
        json={"title": "每周复习", "due_at": due.isoformat(), "recurrence_rule": "FREQ=WEEKLY"},
    )
    assert created.status_code == 200, created.text
    assert created.json()["recurrence_rule"] == "FREQ=WEEKLY"
    completed = client.post(f"/api/v1/todos/{created.json()['id']}/complete", headers=headers)
    assert completed.status_code == 200, completed.text
    assert completed.json()["status"] == "open"
    assert completed.json()["completed_at"] is None
    next_due = datetime.fromisoformat(completed.json()["due_at"])
    assert next_due == due + timedelta(weeks=1)


def test_todo_with_a_due_time_can_be_added_to_the_calendar(client: TestClient) -> None:
    headers = auth_headers()
    created = client.post(
        "/api/v1/todos",
        headers=headers,
        json={"title": "软件工程作业3", "category": "作业", "due_at": "2027-01-15T03:00:00Z"},
    )
    assert created.status_code == 200, created.text
    placed = client.post(f"/api/v1/todos/{created.json()['id']}/calendar", headers=headers)
    assert placed.status_code == 200, placed.text
    body = placed.json()
    assert body["event"]["title"] == "软件工程作业3"
    assert body["event"]["event_type"] == "assignment"
    assert body["todo"]["calendar_event_id"] == body["event"]["id"]
    again = client.post(f"/api/v1/todos/{created.json()['id']}/calendar", headers=headers)
    assert again.status_code == 200, again.text
    assert again.json()["event"]["id"] == body["event"]["id"]


def test_todo_without_a_due_time_stays_off_the_calendar(client: TestClient) -> None:
    headers = auth_headers()
    created = client.post("/api/v1/todos", headers=headers, json={"title": "计算机网络作业", "category": "作业"})
    assert created.status_code == 200, created.text
    placed = client.post(f"/api/v1/todos/{created.json()['id']}/calendar", headers=headers)
    assert placed.status_code == 422
    assert placed.json()["error"]["message"] == "这条待办还没有截止时间，先补上截止时间再加入日历。"
    listed = client.get("/api/v1/events", headers=headers)
    assert listed.json()["items"] == []


def test_todo_calendar_can_sync_to_a_local_reminder(client: TestClient) -> None:
    headers = auth_headers()
    created = client.post(
        "/api/v1/todos",
        headers=headers,
        json={"title": "体育打卡", "due_at": "2026-12-22T13:20:00Z"},
    )
    placed = client.post(f"/api/v1/todos/{created.json()['id']}/calendar", headers=headers)
    assert placed.status_code == 200, placed.text
    synced = client.post(
        f"/api/v1/todos/{created.json()['id']}/calendar/sync",
        headers=headers,
        json={"target": "reminder"},
    )
    assert synced.status_code == 200, synced.text
    assert synced.json()["message"] == "已加上本地提醒。"
    event = client.get(f"/api/v1/events/{placed.json()['event']['id']}", headers=headers)
    assert event.json()["reminder_minutes"] == 0


def test_todo_calendar_sync_to_system_calendar_uses_the_writer(client: TestClient) -> None:
    from app.system_calendar import use_writer

    class MemoryCalendar:
        def __init__(self) -> None:
            self.events: dict[str, object] = {}

        def upsert(self, record) -> None:
            self.events[record.event_id] = record

        def delete(self, event_id: str) -> None:
            self.events.pop(event_id, None)

        def remove_all(self) -> None:
            self.events.clear()

        def replace(self, records) -> None:
            self.events = {record.event_id: record for record in records}

    memory = MemoryCalendar()
    use_writer(memory)
    headers = auth_headers()
    created = client.post(
        "/api/v1/todos",
        headers=headers,
        json={"title": "复习高数", "due_at": "2026-12-23T01:00:00Z"},
    )
    placed = client.post(f"/api/v1/todos/{created.json()['id']}/calendar", headers=headers)
    assert placed.status_code == 200, placed.text
    assert memory.events == {}
    synced = client.post(
        f"/api/v1/todos/{created.json()['id']}/calendar/sync",
        headers=headers,
        json={"target": "system_calendar"},
    )
    assert synced.status_code == 200, synced.text
    assert synced.json()["message"] == "已同步到系统日历。"
    assert placed.json()["event"]["id"] in memory.events


def test_todo_search_uses_the_database(client: TestClient) -> None:
    headers = auth_headers()
    client.post("/api/v1/todos", headers=headers, json={"title": "买教材", "priority": "low"})
    client.post("/api/v1/todos", headers=headers, json={"title": "复习高数", "priority": "high"})
    found = client.get("/api/v1/todos", headers=headers, params={"q": "高数"})
    assert [item["title"] for item in found.json()["items"]] == ["复习高数"]
