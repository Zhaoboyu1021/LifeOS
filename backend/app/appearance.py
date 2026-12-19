from __future__ import annotations

import logging
from io import BytesIO
from pathlib import Path

from PIL import Image, UnidentifiedImageError

from app.config import Settings
from app.errors import ApiError

logger = logging.getLogger("lifeos.appearance")

MAX_BACKGROUND_BYTES = 30 * 1024 * 1024
_COMFORT_BYTES = 2 * 1024 * 1024
_MAX_EDGE = 2560
BACKGROUND_TOO_LARGE = "图片超过 30 MB"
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
        raise ApiError(413, "payload_too_large", BACKGROUND_TOO_LARGE)
    data = _fit(data)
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


def _fit(data: bytes) -> bytes:
    if len(data) <= _COMFORT_BYTES:
        return data
    try:
        with Image.open(BytesIO(data)) as image:
            frames = _frames(image)
            fitted = _encode(image, frames)
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError, ValueError) as exc:
        logger.warning("background image could not be resized: %s", type(exc).__name__)
        raise ApiError(422, "validation_error", "这张图片没法压缩，原来的背景还在") from exc
    if len(fitted) >= len(data):
        return data
    return fitted


def _frames(image: Image.Image) -> list[Image.Image]:
    count = getattr(image, "n_frames", 1)
    frames: list[Image.Image] = []
    for index in range(count):
        image.seek(index)
        frames.append(image.copy())
    return frames


def _encode(image: Image.Image, frames: list[Image.Image]) -> bytes:
    if len(frames) > 1 and (image.format or "").upper() == "GIF":
        resized = [_thumbnail(frame) for frame in frames]
        output = BytesIO()
        resized[0].save(
            output,
            format="GIF",
            save_all=True,
            append_images=resized[1:],
            optimize=True,
            loop=image.info.get("loop", 0),
            duration=[frame.info.get("duration", image.info.get("duration", 100)) for frame in frames],
        )
        return output.getvalue()
    frame = _thumbnail(frames[0])
    output = BytesIO()
    if _has_alpha(frame):
        frame.save(output, format="PNG", optimize=True)
    else:
        frame.convert("RGB").save(output, format="JPEG", quality=85, optimize=True)
    return output.getvalue()


def _thumbnail(frame: Image.Image) -> Image.Image:
    copy = frame.copy()
    copy.thumbnail((_MAX_EDGE, _MAX_EDGE), Image.Resampling.LANCZOS)
    return copy


def _has_alpha(image: Image.Image) -> bool:
    if image.mode in {"RGBA", "LA"}:
        return True
    return image.mode == "P" and "transparency" in image.info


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
