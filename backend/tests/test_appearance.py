from __future__ import annotations

import base64
import os
from io import BytesIO

from fastapi.testclient import TestClient
from PIL import Image

from app.config import Settings
from tests.conftest import auth_headers

PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)
JPEG = b"\xff\xd8\xff" + b"\x00" * 32


def _upload(client: TestClient, name: str, payload: bytes, media: str):
    return client.post(
        "/api/v1/settings/background",
        headers=auth_headers(),
        files={"file": (name, payload, media)},
    )


def test_background_replaces_the_previous_image_and_survives_backup(client: TestClient, settings: Settings) -> None:
    assert client.get("/api/v1/settings", headers=auth_headers()).json()["background"] is False
    missing = client.get("/api/v1/settings/background", headers=auth_headers())
    assert missing.status_code == 404

    saved = _upload(client, "../../room.png", PNG, "image/png")
    assert saved.status_code == 200, saved.text
    assert saved.json()["background"] is True
    stored = settings.data_dir / "uploads" / "appearance" / "background.png"
    assert stored.is_file()
    assert not (settings.data_dir / "room.png").exists()
    documents = client.get("/api/v1/documents", headers=auth_headers())
    assert documents.status_code == 200
    assert documents.json()["items"] == []

    image = client.get("/api/v1/settings/background", headers=auth_headers())
    assert image.status_code == 200
    assert image.content == PNG
    assert image.headers["content-type"].startswith("image/png")

    replaced = _upload(client, "room.jpg", JPEG, "image/jpeg")
    assert replaced.status_code == 200, replaced.text
    assert not stored.exists()
    assert (settings.data_dir / "uploads" / "appearance" / "background.jpg").is_file()
    current = client.get("/api/v1/settings", headers=auth_headers())
    assert current.json()["background"] is True
    themed = client.patch("/api/v1/settings", headers=auth_headers(), json={"theme": "dark"})
    assert themed.json()["theme"] == "dark"
    assert themed.json()["background"] is True

    exported = client.post("/api/v1/data/export", headers=auth_headers())
    assert exported.status_code == 200, exported.text
    removed = client.delete("/api/v1/settings/background", headers=auth_headers())
    assert removed.status_code == 200
    assert removed.json()["background"] is False
    assert client.get("/api/v1/settings/background", headers=auth_headers()).status_code == 404

    imported = client.post(
        "/api/v1/data/import",
        headers=auth_headers(),
        files={"file": ("lifeos-export.zip", exported.content, "application/zip")},
    )
    assert imported.status_code == 200, imported.text
    restored = client.get("/api/v1/settings/background", headers=auth_headers())
    assert restored.status_code == 200
    assert restored.content == JPEG

    purged = client.post("/api/v1/data/purge", headers=auth_headers())
    assert purged.status_code == 200, purged.text
    assert client.get("/api/v1/settings", headers=auth_headers()).json()["background"] is False
    assert client.get("/api/v1/settings/background", headers=auth_headers()).status_code == 404


def test_background_rejects_other_files_and_keeps_the_saved_image(client: TestClient, settings: Settings) -> None:
    assert _upload(client, "room.png", PNG, "image/png").status_code == 200
    rejected = _upload(client, "icon.svg", b"<svg xmlns='http://www.w3.org/2000/svg'></svg>", "image/svg+xml")
    assert rejected.status_code == 422
    assert "PNG" in rejected.json()["error"]["message"]
    oversized = _upload(client, "big.png", PNG + b"\x00" * (30 * 1024 * 1024), "image/png")
    assert oversized.status_code == 413
    assert "30 MB" in oversized.json()["error"]["message"]
    unreadable = _upload(client, "broken.png", b"\x89PNG\r\n\x1a\n" + b"\x00" * (3 * 1024 * 1024), "image/png")
    assert unreadable.status_code == 422
    assert "没法压缩" in unreadable.json()["error"]["message"]
    kept = client.get("/api/v1/settings/background", headers=auth_headers())
    assert kept.status_code == 200
    assert kept.content == PNG
    assert (settings.data_dir / "uploads" / "appearance" / "background.png").is_file()


def test_background_shrinks_a_large_photo(client: TestClient, settings: Settings) -> None:
    noise = Image.frombytes("RGB", (400, 300), os.urandom(400 * 300 * 3))
    source = noise.resize((4000, 3000), Image.Resampling.NEAREST)
    payload = BytesIO()
    source.save(payload, format="JPEG", quality=95)
    original = payload.getvalue()
    assert len(original) > 2 * 1024 * 1024

    saved = _upload(client, "room.jpg", original, "image/jpeg")
    assert saved.status_code == 200, saved.text
    stored = settings.data_dir / "uploads" / "appearance" / "background.jpg"
    assert stored.is_file()
    assert stored.stat().st_size < len(original)
    with Image.open(stored) as image:
        assert max(image.size) <= 2560
