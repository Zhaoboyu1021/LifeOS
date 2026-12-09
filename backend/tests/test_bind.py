from __future__ import annotations

import os
import subprocess
import sys
import urllib.request
from pathlib import Path

import pytest

from app.config import load_settings

BACKEND_ROOT = Path(__file__).resolve().parents[1]


def test_public_host_is_rejected(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setenv("LIFEOS_TOKEN", "token")
    monkeypatch.setenv("LIFEOS_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("LIFEOS_HOST", "0.0.0.0")
    with pytest.raises(RuntimeError, match="127.0.0.1"):
        load_settings()


def test_server_binds_loopback_and_answers_health(tmp_path: Path) -> None:
    env = os.environ.copy()
    env.update(
        {
            "LIFEOS_TOKEN": "bind-token",
            "LIFEOS_DATA_DIR": str(tmp_path),
            "LIFEOS_HOST": "127.0.0.1",
            "PYTHONUNBUFFERED": "1",
        }
    )
    process = subprocess.Popen(
        [sys.executable, "-m", "app"],
        cwd=BACKEND_ROOT,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    assert process.stdout is not None
    try:
        line = process.stdout.readline()
        assert line.startswith("LIFEOS_READY port=")
        port = int(line.strip().split("=", 1)[1])
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=5) as response:
            assert response.status == 200
            assert b'"ok"' in response.read()
    finally:
        process.terminate()
        process.wait(timeout=5)
