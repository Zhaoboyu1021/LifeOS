from __future__ import annotations

from fastapi.testclient import TestClient

from tests.conftest import auth_headers


def test_work_identity_hides_research_until_the_user_turns_it_on(client: TestClient) -> None:
    headers = auth_headers()
    unset = client.get("/api/v1/settings", headers=headers)
    assert "competitions" in unset.json()["modules"]
    assert "papers" in unset.json()["modules"]
    client.post("/api/v1/profile/identity", headers=headers, json={"identity_type": "professional"})
    current = client.get("/api/v1/settings", headers=headers)
    assert current.status_code == 200
    assert current.json()["modules"] == ["today", "information", "calendar", "todos", "documents"]

    saved = client.patch(
        "/api/v1/settings",
        headers=headers,
        json={"modules": ["today", "information", "papers", "calendar", "todos", "documents"]},
    )
    assert saved.status_code == 200
    assert saved.json()["modules"] == ["today", "information", "papers", "calendar", "todos", "documents"]

    client.post("/api/v1/profile/identity", headers=headers, json={"identity_type": "student"})
    again = client.get("/api/v1/settings", headers=headers)
    assert "papers" in again.json()["modules"]
    assert "competitions" not in again.json()["modules"]

    rejected = client.patch("/api/v1/settings", headers=headers, json={"modules": ["mail"]})
    assert rejected.status_code == 422


def test_open_at_login_is_stored_and_defaults_off(client: TestClient) -> None:
    current = client.get("/api/v1/settings", headers=auth_headers())
    assert current.status_code == 200
    assert current.json()["open_at_login"] is False

    saved = client.patch("/api/v1/settings", headers=auth_headers(), json={"open_at_login": True})
    assert saved.status_code == 200
    assert saved.json()["open_at_login"] is True

    again = client.get("/api/v1/settings", headers=auth_headers())
    assert again.json()["open_at_login"] is True
