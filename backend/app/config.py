from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

LOOPBACK_HOSTS = frozenset({"127.0.0.1", "localhost"})


@dataclass(frozen=True)
class Settings:
    token: str
    data_dir: Path
    host: str
    max_upload_bytes: int = 20 * 1024 * 1024

    @property
    def database_url(self) -> str:
        return f"sqlite:///{self.data_dir / 'lifeos.sqlite3'}"


def load_settings() -> Settings:
    token = os.environ.get("LIFEOS_TOKEN", "").strip()
    if not token:
        raise RuntimeError("LIFEOS_TOKEN is required")
    host = os.environ.get("LIFEOS_HOST", "127.0.0.1").strip()
    if host not in LOOPBACK_HOSTS:
        raise RuntimeError("LifeOS only listens on 127.0.0.1")
    data_dir = Path(os.environ.get("LIFEOS_DATA_DIR", "")).expanduser()
    if not str(data_dir):
        raise RuntimeError("LIFEOS_DATA_DIR is required")
    data_dir.mkdir(parents=True, exist_ok=True)
    return Settings(token=token, data_dir=data_dir, host="127.0.0.1")
