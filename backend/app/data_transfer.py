from __future__ import annotations

import io
import json
import logging
import shutil
import sqlite3
import tempfile
import zipfile
from pathlib import Path
from typing import BinaryIO

from app.config import Settings
from app.errors import ApiError
from app.system_calendar import SystemCalendarError, enabled_in_database, get_writer

logger = logging.getLogger("lifeos.data")

FORMAT = "lifeos-export"
FORMAT_VERSION = 1
MAX_ARCHIVE_BYTES = 256 * 1024 * 1024
MAX_ENTRIES = 2000

# 这些表是换电脑时要带走的记录。调度任务和任务日志由本机重新生成，不放进备份。
TABLES = (
    "user_profiles",
    "user_interests",
    "app_settings",
    "information_sources",
    "information_items",
    "competitions",
    "research_papers",
    "calendar_events",
    "todo_items",
    "reminders",
    "notifications",
    "uploaded_documents",
    "import_records",
    "extracted_events",
    "conversations",
    "conversation_messages",
    "assistant_actions",
)
PURGE_TABLES = tuple(table for table in TABLES if table != "app_settings") + ("job_logs",)


def build_export(settings: Settings) -> bytes:
    database = _database_path(settings)
    with tempfile.TemporaryDirectory() as temporary:
        snapshot = Path(temporary) / "lifeos.sqlite3"
        _snapshot_database(database, snapshot)
        schema = _schema_version(snapshot)
        manifest = {"format": FORMAT, "format_version": FORMAT_VERSION, "schema": schema}
        buffer = tempfile.SpooledTemporaryFile(max_size=1024 * 1024)
        with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False))
            archive.write(snapshot, "lifeos.sqlite3")
            for path, name in _upload_files(settings.data_dir):
                archive.write(path, name)
        buffer.seek(0)
        return buffer.read()


def restore_export(settings: Settings, source: BinaryIO) -> None:
    payload = _read_limited(source)
    with tempfile.TemporaryDirectory() as temporary:
        root = Path(temporary)
        snapshot, staged_uploads = _unpack(root, payload)
        live = _database_path(settings)
        if _schema_version(snapshot) != _schema_version(live):
            raise ApiError(422, "validation_error", "这份备份的数据库版本和当前 LifeOS 不一致，不能导入")
        try:
            _replace_tables(live, snapshot)
        except ApiError:
            raise
        except sqlite3.Error as exc:
            logger.warning("data import failed before commit: %s", type(exc).__name__)
            raise ApiError(422, "validation_error", "这份备份没有写入，原来的数据还在") from exc
        try:
            _replace_uploads(settings.data_dir, staged_uploads)
            _clear_directory(settings.data_dir / "cache")
        except Exception as exc:
            logger.warning("data import committed but files were not replaced: %s", type(exc).__name__)
            raise ApiError(500, "internal_error", "数据库已经换成这份备份，上传的文件没有全部换过去。请再导入一次。") from exc


def clear_local_data(settings: Settings) -> None:
    database = _database_path(settings)
    try:
        _delete_tables(database, PURGE_TABLES)
        _reset_rank_weights(database)
    except sqlite3.Error as exc:
        logger.warning("data purge failed before commit: %s", type(exc).__name__)
        raise ApiError(500, "internal_error", "没有清除，原来的数据还在") from exc
    try:
        _clear_directory(settings.data_dir / "uploads")
        _clear_directory(settings.data_dir / "cache")
    except Exception as exc:
        logger.warning("data purge committed but files remain: %s", type(exc).__name__)
        raise ApiError(500, "internal_error", "记录已经清除，有的文件没有删掉") from exc
    if not enabled_in_database(database):
        return
    try:
        get_writer().remove_all()
    except SystemCalendarError as exc:
        logger.warning("data purge committed but the system calendar remains")
        raise ApiError(500, "internal_error", "记录已经清除，系统日历里的 LifeOS 日历没有删掉") from exc


def _database_path(settings: Settings) -> Path:
    return settings.data_dir / "lifeos.sqlite3"


def _snapshot_database(source: Path, destination: Path) -> None:
    origin = sqlite3.connect(source, timeout=30)
    try:
        copied = sqlite3.connect(destination)
        try:
            origin.backup(copied)
        finally:
            copied.close()
    finally:
        origin.close()


def _schema_version(database: Path) -> str:
    connection = sqlite3.connect(database)
    try:
        try:
            row = connection.execute("SELECT version_num FROM alembic_version").fetchone()
        except sqlite3.Error as exc:
            raise ApiError(422, "validation_error", "这份备份不是 LifeOS 的数据库") from exc
    finally:
        connection.close()
    if row is None or not row[0]:
        raise ApiError(422, "validation_error", "这份备份没有数据库版本")
    return str(row[0])


def _upload_files(data_dir: Path) -> list[tuple[Path, str]]:
    root = data_dir / "uploads"
    if not root.is_dir():
        return []
    found: list[tuple[Path, str]] = []
    for path in root.rglob("*"):
        if path.is_symlink() or not path.is_file():
            continue
        if not _contained(root, path):
            continue
        found.append((path, path.relative_to(data_dir).as_posix()))
    return found


def _read_limited(source: BinaryIO) -> bytes:
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = source.read(1024 * 1024)
        if not chunk:
            break
        total += len(chunk)
        if total > MAX_ARCHIVE_BYTES:
            raise ApiError(413, "payload_too_large", "备份超过 256 MB")
        chunks.append(chunk)
    if total == 0:
        raise ApiError(422, "validation_error", "文件是空的")
    return b"".join(chunks)


def _unpack(root: Path, payload: bytes) -> tuple[Path, Path]:
    try:
        archive = zipfile.ZipFile(io.BytesIO(payload))
    except zipfile.BadZipFile as exc:
        raise ApiError(422, "validation_error", "这不是 LifeOS 的备份") from exc
    with archive:
        entries = [info for info in archive.infolist() if not info.is_dir()]
        if len(entries) > MAX_ENTRIES:
            raise ApiError(413, "payload_too_large", "备份里的文件太多")
        uncompressed = sum(info.file_size for info in entries)
        if uncompressed > MAX_ARCHIVE_BYTES:
            raise ApiError(413, "payload_too_large", "备份超过 256 MB")
        names = [_zip_name(info.filename) for info in entries]
        if "manifest.json" not in names or "lifeos.sqlite3" not in names:
            raise ApiError(422, "validation_error", "这不是 LifeOS 的备份")
        for name in names:
            if name in {"manifest.json", "lifeos.sqlite3"}:
                continue
            if not name.startswith("uploads/") or name == "uploads/model-key.bin" or name.endswith("/model-key.bin"):
                raise ApiError(422, "validation_error", "备份里有数据目录以外的路径")
        manifest_bytes = archive.read("manifest.json")
        archive.extract("lifeos.sqlite3", root)
        uploads = root / "uploads"
        for name in names:
            if name.startswith("uploads/"):
                archive.extract(name, root)
    try:
        manifest = json.loads(manifest_bytes.decode("utf-8"))
    except (UnicodeError, json.JSONDecodeError) as exc:
        raise ApiError(422, "validation_error", "这不是 LifeOS 的备份") from exc
    if not isinstance(manifest, dict) or manifest.get("format") != FORMAT or manifest.get("format_version") != FORMAT_VERSION:
        raise ApiError(422, "validation_error", "这不是 LifeOS 的备份")
    snapshot = root / "lifeos.sqlite3"
    if manifest.get("schema") != _schema_version(snapshot):
        raise ApiError(422, "validation_error", "这不是 LifeOS 的备份")
    return snapshot, uploads


def _zip_name(name: str) -> str:
    pure = Path(name)
    if pure.is_absolute() or ".." in pure.parts or "\\" in name or name.startswith("/"):
        raise ApiError(422, "validation_error", "备份里有数据目录以外的路径")
    return pure.as_posix()


def _replace_tables(database: Path, snapshot: Path) -> None:
    connection = sqlite3.connect(database, timeout=30)
    attached = False
    try:
        connection.execute("PRAGMA busy_timeout=30000")
        connection.execute("PRAGMA foreign_keys=OFF")
        connection.execute("ATTACH DATABASE ? AS incoming", (str(snapshot),))
        attached = True
        try:
            connection.execute("BEGIN")
            for table in TABLES:
                present = connection.execute(
                    "SELECT 1 FROM incoming.sqlite_master WHERE type='table' AND name=?",
                    (table,),
                ).fetchone()
                if present is None:
                    raise ApiError(422, "validation_error", "这份备份不完整")
                connection.execute(f"DELETE FROM {table}")
                connection.execute(f"INSERT INTO {table} SELECT * FROM incoming.{table}")
            if connection.execute("PRAGMA foreign_key_check").fetchall():
                raise ApiError(422, "validation_error", "这份备份里的记录对不上")
            connection.execute("COMMIT")
        except Exception:
            connection.execute("ROLLBACK")
            raise
    finally:
        if attached:
            connection.execute("DETACH DATABASE incoming")
        connection.execute("PRAGMA foreign_keys=ON")
        connection.close()


def _reset_rank_weights(database: Path) -> None:
    connection = sqlite3.connect(database, timeout=30)
    try:
        connection.execute("DELETE FROM app_settings WHERE key = 'rank_weights'")
        connection.commit()
    finally:
        connection.close()


def _delete_tables(database: Path, tables: tuple[str, ...]) -> None:
    connection = sqlite3.connect(database, timeout=30)
    try:
        connection.execute("PRAGMA busy_timeout=30000")
        connection.execute("PRAGMA foreign_keys=OFF")
        try:
            connection.execute("BEGIN")
            for table in tables:
                connection.execute(f"DELETE FROM {table}")
            connection.execute("COMMIT")
        except Exception:
            connection.execute("ROLLBACK")
            raise
        finally:
            connection.execute("PRAGMA foreign_keys=ON")
    finally:
        connection.close()


def _replace_uploads(data_dir: Path, staged_uploads: Path) -> None:
    target = data_dir / "uploads"
    previous = data_dir / "uploads.previous"
    if previous.exists():
        shutil.rmtree(previous)
    if target.exists():
        target.rename(previous)
    try:
        if staged_uploads.exists():
            staged_uploads.rename(target)
        else:
            target.mkdir()
    except Exception:
        if not target.exists() and previous.exists():
            previous.rename(target)
        raise
    if previous.exists():
        shutil.rmtree(previous)


def _clear_directory(root: Path) -> None:
    if not root.exists():
        return
    for child in list(root.iterdir()):
        if child.is_symlink():
            child.unlink()
            continue
        if not _contained(root, child):
            continue
        if child.is_dir():
            shutil.rmtree(child)
        else:
            child.unlink()


def _contained(root: Path, path: Path) -> bool:
    try:
        path.resolve().relative_to(root.resolve())
    except ValueError:
        return False
    return True
