from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

from app.paths import bundle_root

SOURCE = Path(__file__).with_name("vision_ocr.swift")


class OcrError(RuntimeError):
    pass


def recognize_image(image_path: Path, cache_dir: Path) -> str:
    binary = _binary(cache_dir)
    completed = subprocess.run(
        [str(binary), str(image_path)],
        check=False,
        capture_output=True,
        text=True,
        timeout=30,
    )
    if completed.returncode != 0:
        message = completed.stderr.strip() or "没有识别出文字"
        raise OcrError(message)
    text = completed.stdout.strip()
    if not text:
        raise OcrError("没有识别出文字")
    return text


def _binary(cache_dir: Path) -> Path:
    cache_dir.mkdir(parents=True, exist_ok=True)
    bundled = bundle_root() / "bin" / "lifeos-vision-ocr"
    if bundled.is_file():
        if os.access(bundled, os.X_OK):
            return bundled
        target = cache_dir / "lifeos-vision-ocr"
        if not target.exists():
            shutil.copy2(bundled, target)
            target.chmod(0o755)
        return target
    target = cache_dir / "lifeos-vision-ocr"
    if target.exists():
        return target
    completed = subprocess.run(
        ["swiftc", str(SOURCE), "-o", str(target)],
        check=False,
        capture_output=True,
        text=True,
        timeout=180,
    )
    if completed.returncode != 0 or not target.exists():
        message = completed.stderr.strip() or "无法编译本地 OCR"
        raise OcrError(message)
    return target
