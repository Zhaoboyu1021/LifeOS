from __future__ import annotations

from fastapi.testclient import TestClient

from tests.conftest import auth_headers


def test_open_at_login_is_stored_and_defaults_off(client: TestClient) -> None:
    current = client.get("/api/v1/settings", headers=auth_headers())
    assert current.status_code == 200
    assert current.json()["open_at_login"] is False

    saved = client.patch("/api/v1/settings", headers=auth_headers(), json={"open_at_login": True})
    assert saved.status_code == 200
    assert saved.json()["open_at_login"] is True

    again = client.get("/api/v1/settings", headers=auth_headers())
    assert again.json()["open_at_login"] is True
