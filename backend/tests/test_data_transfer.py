from __future__ import annotations

import io
import json
import sqlite3
import zipfile
from pathlib import Path

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from tests.conftest import auth_headers


def _event(client: TestClient, title: str) -> None:
    response = client.post(
        "/api/v1/events",
        headers=auth_headers(),
        json={
            "title": title,
            "event_type": "course",
            "start_at": "2026-12-09T01:00:00Z",
            "end_at": "2026-12-09T02:00:00Z",
        },
    )
    assert response.status_code == 200, response.text


def _titles(client: TestClient) -> list[str]:
    response = client.get(
        "/api/v1/events",
        headers=auth_headers(),
        params={"start": "2020-01-01T00:00:00Z", "end": "2030-01-01T00:00:00Z"},
    )
    assert response.status_code == 200, response.text
    return [item["title"] for item in response.json()["items"]]


def _store_upload(data_dir: Path, name: str, content: bytes) -> None:
    relative = f"uploads/{name}"
    path = data_dir / relative
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content)
    connection = sqlite3.connect(data_dir / "lifeos.sqlite3")
    connection.execute(
        """
        INSERT INTO uploaded_documents
        (id, profile_id, original_name, stored_path, media_type, byte_size, sha256, status,
         error_message, warning, extractor, created_at)
        VALUES (?, NULL, ?, ?, 'application/octet-stream', ?, ?, 'extracted', NULL, NULL, NULL, '2026-12-14 00:00:00')
        """,
        (name, name, relative, len(content), "ab" * 32),
    )
    connection.commit()
    connection.close()


def test_export_contains_the_database_and_upload_but_not_the_key(settings: Settings) -> None:
    secret = b"model-key-secret"
    (settings.data_dir / "model-key.bin").write_bytes(secret)
    with TestClient(create_app(settings)) as client:
        _event(client, "线性代数")
        _store_upload(settings.data_dir, "note.bin", b"exam-file")
        exported = client.post("/api/v1/data/export", headers=auth_headers())
    assert exported.status_code == 200, exported.text
    with zipfile.ZipFile(io.BytesIO(exported.content)) as archive:
        names = set(archive.namelist())
        manifest = json.loads(archive.read("manifest.json"))
    assert "lifeos.sqlite3" in names
    assert "uploads/note.bin" in names
    assert "model-key.bin" not in names
    assert secret not in exported.content
    assert manifest["format"] == "lifeos-export"
    assert manifest["format_version"] == 1


def test_import_restores_the_event_and_file_on_another_database(tmp_path: Path) -> None:
    origin_dir = tmp_path / "origin"
    other_dir = tmp_path / "other"
    origin_dir.mkdir()
    other_dir.mkdir()
    origin = Settings(token="test-token", data_dir=origin_dir, host="127.0.0.1")
    other = Settings(token="test-token", data_dir=other_dir, host="127.0.0.1")
    with TestClient(create_app(origin)) as source:
        _event(source, "线性代数")
        _store_upload(origin.data_dir, "note.bin", b"exam-file")
        exported = source.post("/api/v1/data/export", headers=auth_headers())
    assert exported.status_code == 200, exported.text
    with TestClient(create_app(other)) as target:
        _event(target, "另一台电脑")
        imported = target.post(
            "/api/v1/data/import",
            headers=auth_headers(),
            files={"file": ("lifeos-export.zip", exported.content, "application/zip")},
        )
        assert imported.status_code == 200, imported.text
        assert _titles(target) == ["线性代数"]
        assert (other.data_dir / "uploads" / "note.bin").read_bytes() == b"exam-file"


def test_import_rejects_a_path_outside_the_archive(settings: Settings) -> None:
    (settings.data_dir / "model-key.bin").write_bytes(b"keep-me")
    with TestClient(create_app(settings)) as client:
        _event(client, "线性代数")
        exported = client.post("/api/v1/data/export", headers=auth_headers())
        assert exported.status_code == 200
        hostile = io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(exported.content)) as original, zipfile.ZipFile(hostile, "w") as rewritten:
            for info in original.infolist():
                rewritten.writestr(info.filename, original.read(info.filename))
            rewritten.writestr("../model-key.bin", b"replaced")
        rejected = client.post(
            "/api/v1/data/import",
            headers=auth_headers(),
            files={"file": ("lifeos-export.zip", hostile.getvalue(), "application/zip")},
        )
        assert rejected.status_code == 422
        assert rejected.json()["error"]["message"] == "备份里有数据目录以外的路径"
        assert _titles(client) == ["线性代数"]
    assert (settings.data_dir / "model-key.bin").read_bytes() == b"keep-me"


def test_import_rejects_a_different_schema_version(settings: Settings) -> None:
    with TestClient(create_app(settings)) as client:
        _event(client, "线性代数")
        exported = client.post("/api/v1/data/export", headers=auth_headers())
        assert exported.status_code == 200
        snapshot = settings.data_dir / "rewritten.sqlite3"
        with zipfile.ZipFile(io.BytesIO(exported.content)) as original:
            snapshot.write_bytes(original.read("lifeos.sqlite3"))
            manifest = json.loads(original.read("manifest.json"))
            extras = {
                info.filename: original.read(info.filename)
                for info in original.infolist()
                if info.filename not in {"manifest.json", "lifeos.sqlite3"}
            }
        rewrite = sqlite3.connect(snapshot)
        rewrite.execute("UPDATE alembic_version SET version_num = '0000_other'")
        rewrite.commit()
        rewrite.close()
        manifest["schema"] = "0000_other"
        packed = io.BytesIO()
        with zipfile.ZipFile(packed, "w") as rewritten:
            rewritten.writestr("manifest.json", json.dumps(manifest))
            rewritten.write(snapshot, "lifeos.sqlite3")
            for name, payload in extras.items():
                rewritten.writestr(name, payload)
        rejected = client.post(
            "/api/v1/data/import",
            headers=auth_headers(),
            files={"file": ("lifeos-export.zip", packed.getvalue(), "application/zip")},
        )
        assert rejected.status_code == 422
        assert rejected.json()["error"]["message"] == "这份备份的数据库版本和当前 LifeOS 不一致，不能导入"
        assert _titles(client) == ["线性代数"]


def test_empty_import_leaves_the_event(settings: Settings) -> None:
    with TestClient(create_app(settings)) as client:
        _event(client, "线性代数")
        rejected = client.post(
            "/api/v1/data/import",
            headers=auth_headers(),
            files={"file": ("lifeos-export.zip", b"", "application/zip")},
        )
        assert rejected.status_code == 422
        assert rejected.json()["error"]["message"] == "文件是空的"
        assert _titles(client) == ["线性代数"]


def test_purge_removes_user_data_and_keeps_settings_and_the_key(settings: Settings) -> None:
    (settings.data_dir / "model-key.bin").write_bytes(b"keep-me")
    with TestClient(create_app(settings)) as client:
        _event(client, "线性代数")
        _store_upload(settings.data_dir, "note.bin", b"exam-file")
        theme = client.patch("/api/v1/settings", headers=auth_headers(), json={"theme": "dark"})
        assert theme.status_code == 200, theme.text
        purged = client.post("/api/v1/data/purge", headers=auth_headers())
        assert purged.status_code == 200, purged.text
        assert _titles(client) == []
        profile = client.get("/api/v1/profile", headers=auth_headers())
        assert profile.json()["onboarding_completed"] is False
        assert client.get("/api/v1/settings", headers=auth_headers()).json()["theme"] == "dark"
        assert not (settings.data_dir / "uploads" / "note.bin").exists()
    assert (settings.data_dir / "model-key.bin").read_bytes() == b"keep-me"
