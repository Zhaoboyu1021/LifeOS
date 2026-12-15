from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


@pytest.fixture(autouse=True)
def _quiet_system_calendar():
    from app.system_calendar import NullCalendar, use_writer

    use_writer(NullCalendar())
    yield
    use_writer(None)


@pytest.fixture(autouse=True)
def _clear_model_key(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.ai.secrets import clear_model_key

    monkeypatch.delenv("LIFEOS_MODEL_API_KEY", raising=False)
    clear_model_key()
    yield
    clear_model_key()


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return Settings(token="test-token", data_dir=tmp_path, host="127.0.0.1")


@pytest.fixture
def client(settings: Settings) -> TestClient:
    app = create_app(settings)
    with TestClient(app) as test_client:
        yield test_client


def auth_headers(token: str = "test-token") -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}
