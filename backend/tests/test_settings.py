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
    assert current.json()["modules"] == ["today", "information", "calendar", "todos", "timer", "documents"]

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


def test_saved_modules_gain_timer_once_and_can_turn_it_off(client: TestClient) -> None:
    headers = auth_headers()
    from app.models import AppSetting, utcnow

    db = client.app.state.session_factory()
    try:
        db.add(
            AppSetting(
                key="modules",
                value={"enabled": ["today", "todos", "documents"]},
                updated_at=utcnow(),
            )
        )
        db.commit()
    finally:
        db.close()

    first = client.get("/api/v1/settings", headers=headers)
    assert first.status_code == 200
    assert first.json()["modules"] == ["today", "todos", "timer", "documents"]

    saved = client.patch(
        "/api/v1/settings",
        headers=headers,
        json={"modules": ["today", "todos", "documents"]},
    )
    assert saved.status_code == 200
    assert saved.json()["modules"] == ["today", "todos", "documents"]

    again = client.get("/api/v1/settings", headers=headers)
    assert again.json()["modules"] == ["today", "todos", "documents"]


def test_text_style_defaults_to_the_theme_and_can_be_chosen(client: TestClient) -> None:
    headers = auth_headers()
    current = client.get("/api/v1/settings", headers=headers)
    assert current.status_code == 200
    assert current.json()["text_color"] is None
    assert current.json()["text_opacity"] == 100

    saved = client.patch(
        "/api/v1/settings",
        headers=headers,
        json={"text_color": "#111111", "text_opacity": 80},
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["text_color"] == "#111111"
    assert saved.json()["text_opacity"] == 80

    again = client.get("/api/v1/settings", headers=headers)
    assert again.json()["text_color"] == "#111111"
    assert again.json()["text_opacity"] == 80

    cleared = client.patch("/api/v1/settings", headers=headers, json={"text_color": ""})
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["text_color"] is None
    assert cleared.json()["text_opacity"] == 80

    rejected = client.patch("/api/v1/settings", headers=headers, json={"text_color": "black", "text_opacity": 5})
    assert rejected.status_code == 422
    assert "字体颜色" in rejected.json()["error"]["message"]


def test_open_at_login_is_stored_and_defaults_off(client: TestClient) -> None:
    current = client.get("/api/v1/settings", headers=auth_headers())
    assert current.status_code == 200
    assert current.json()["open_at_login"] is False

    saved = client.patch("/api/v1/settings", headers=auth_headers(), json={"open_at_login": True})
    assert saved.status_code == 200
    assert saved.json()["open_at_login"] is True

    again = client.get("/api/v1/settings", headers=auth_headers())
    assert again.json()["open_at_login"] is True
