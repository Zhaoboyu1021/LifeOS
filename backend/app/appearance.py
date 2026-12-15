from __future__ import annotations

import logging
from pathlib import Path

from app.config import Settings
from app.errors import ApiError

logger = logging.getLogger("lifeos.appearance")

MAX_BACKGROUND_BYTES = 8 * 1024 * 1024
_MEDIA = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
}


def background_is_set(settings: Settings) -> bool:
    return _find(settings) is not None


def read_background(settings: Settings) -> tuple[bytes, str]:
    path = _find(settings)
    if path is None:
        raise ApiError(404, "not_found", "还没有自定义背景")
    try:
        data = path.read_bytes()
    except OSError as exc:
        logger.warning("background image could not be read: %s", type(exc).__name__)
        raise ApiError(500, "internal_error", "背景没有读出来") from exc
    media = _MEDIA.get(path.suffix.lower())
    if media is None:
        raise ApiError(404, "not_found", "还没有自定义背景")
    return data, media


def save_background(settings: Settings, data: bytes) -> None:
    if len(data) == 0:
        raise ApiError(422, "validation_error", "图片是空的")
    if len(data) > MAX_BACKGROUND_BYTES:
        raise ApiError(413, "payload_too_large", "图片超过 8 MB")
    suffix = _suffix_for(data)
    root = _directory(settings)
    root.mkdir(parents=True, exist_ok=True)
    destination = (root / f"background{suffix}").resolve()
    if not _contained(root, destination):
        raise ApiError(500, "internal_error", "背景没有保存，原来的背景还在")
    temporary = root / ".background.write"
    try:
        temporary.write_bytes(data)
        temporary.replace(destination)
        for path in list(root.iterdir()):
            if path.name == destination.name or not path.name.startswith("background"):
                continue
            if path.is_symlink() or path.is_file():
                path.unlink()
    except OSError as exc:
        logger.warning("background image was not saved: %s", type(exc).__name__)
        raise ApiError(500, "internal_error", "背景没有保存，原来的背景还在") from exc
    finally:
        if temporary.exists():
            temporary.unlink()


def clear_background(settings: Settings) -> None:
    root = _directory(settings)
    if not root.is_dir():
        return
    try:
        for path in list(root.iterdir()):
            if path.is_symlink() or (path.is_file() and path.name.startswith("background")):
                path.unlink()
    except OSError as exc:
        logger.warning("background image was not removed: %s", type(exc).__name__)
        raise ApiError(500, "internal_error", "背景没有去掉") from exc


def _directory(settings: Settings) -> Path:
    return settings.data_dir / "uploads" / "appearance"


def _find(settings: Settings) -> Path | None:
    root = _directory(settings)
    if not root.is_dir():
        return None
    found: list[Path] = []
    for path in root.iterdir():
        if path.is_symlink() or not path.is_file():
            continue
        if path.suffix.lower() not in _MEDIA or not path.name.startswith("background"):
            continue
        if _contained(root, path):
            found.append(path)
    if not found:
        return None
    found.sort(key=lambda item: item.stat().st_mtime, reverse=True)
    return found[0]


def _suffix_for(data: bytes) -> str:
    if len(data) < 16:
        raise ApiError(422, "validation_error", "只接受 PNG、JPG、WEBP 和 GIF")
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if data.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return ".gif"
    if len(data) >= 12 and data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return ".webp"
    raise ApiError(422, "validation_error", "只接受 PNG、JPG、WEBP 和 GIF")


def _contained(root: Path, path: Path) -> bool:
    try:
        path.resolve().relative_to(root.resolve())
    except ValueError:
        return False
    return True
