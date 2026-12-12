from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import create_app
from tests.conftest import auth_headers


def test_interest_tag_can_be_added_and_removed(client) -> None:
    created = client.post(
        "/api/v1/interests",
        headers=auth_headers(),
        json={"kind": "custom", "value": "机器学习", "origin": "explicit"},
    )
    assert created.status_code == 409

    client.post("/api/v1/profile/identity", headers=auth_headers(), json={"identity_type": "student"})
    created = client.post(
        "/api/v1/interests",
        headers=auth_headers(),
        json={"kind": "custom", "value": "机器学习", "origin": "explicit"},
    )
    assert created.status_code == 200, created.text
    again = client.post(
        "/api/v1/interests",
        headers=auth_headers(),
        json={"kind": "custom", "value": "机器学习", "origin": "explicit"},
    )
    assert again.json()["id"] == created.json()["id"]
    listed = client.get("/api/v1/interests", headers=auth_headers())
    assert [item["value"] for item in listed.json()["items"]] == ["机器学习"]
    removed = client.delete(f"/api/v1/interests/{created.json()['id']}", headers=auth_headers())
    assert removed.status_code == 200
    assert client.get("/api/v1/interests", headers=auth_headers()).json()["items"] == []


def test_empty_database_returns_an_incomplete_profile(client) -> None:
    response = client.get("/api/v1/profile", headers=auth_headers())
    assert response.status_code == 200
    body = response.json()
    assert body["id"] is None
    assert body["onboarding_completed"] is False


def test_professional_choice_does_not_finish_onboarding(client) -> None:
    response = client.post(
        "/api/v1/profile/identity",
        headers=auth_headers(),
        json={"identity_type": "professional"},
    )
    assert response.status_code == 200
    assert response.json()["identity_type"] == "professional"
    assert response.json()["onboarding_completed"] is False


def test_student_profile_survives_a_new_process(settings) -> None:
    payload = {
        "nickname": "小林",
        "school": "北京师范大学",
        "major": "计算机",
        "grade_level": "大三",
        "education_stage": "本科",
        "internship_direction": "",
        "further_study_goal": None,
        "push_preferences": {"categories": ["竞赛"]},
        "reminder_preferences": {"time": "21:30"},
        "interests": [{"kind": "domain", "value": "人工智能", "origin": "explicit"}],
        "complete": True,
    }
    with TestClient(create_app(settings)) as first:
        first.post("/api/v1/profile/identity", headers=auth_headers(), json={"identity_type": "student"})
        saved = first.put("/api/v1/profile", headers=auth_headers(), json=payload)
        assert saved.status_code == 200
        assert saved.json()["onboarding_completed"] is True

    with TestClient(create_app(settings)) as second:
        loaded = second.get("/api/v1/profile", headers=auth_headers())
        assert loaded.status_code == 200
        body = loaded.json()
        assert body["nickname"] == "小林"
        assert body["school"] == "北京师范大学"
        assert body["onboarding_completed"] is True
        assert body["interests"][0]["value"] == "人工智能"


def test_clearing_identity_returns_to_the_welcome_choice(client) -> None:
    headers = auth_headers()
    client.post("/api/v1/profile/identity", headers=headers, json={"identity_type": "professional"})
    cleared = client.post("/api/v1/profile/identity", headers=headers, json={"identity_type": None})
    assert cleared.status_code == 200
    assert cleared.json()["identity_type"] is None
    assert cleared.json()["onboarding_completed"] is False
