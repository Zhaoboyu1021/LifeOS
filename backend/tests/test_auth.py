from __future__ import annotations

from tests.conftest import auth_headers


def test_health_does_not_require_a_token(client) -> None:
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_profile_requires_a_session_token(client) -> None:
    response = client.get("/api/v1/profile")
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "unauthorized"


def test_wrong_token_is_rejected(client) -> None:
    response = client.get("/api/v1/profile", headers=auth_headers("other-token"))
    assert response.status_code == 401
