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


def test_todo_search_uses_the_database(client: TestClient) -> None:
    headers = auth_headers()
    client.post("/api/v1/todos", headers=headers, json={"title": "买教材", "priority": "low"})
    client.post("/api/v1/todos", headers=headers, json={"title": "复习高数", "priority": "high"})
    found = client.get("/api/v1/todos", headers=headers, params={"q": "高数"})
    assert [item["title"] for item in found.json()["items"]] == ["复习高数"]
