from __future__ import annotations

import os
import shutil
import subprocess
import sys
import unicodedata
from pathlib import Path

from app.paths import bundle_root

SOURCE = Path(__file__).with_name("vision_ocr.swift")
_ENGINE = None


class OcrError(RuntimeError):
    pass


def recognize_image(image_path: Path, cache_dir: Path) -> str:
    cells = recognize_cells(image_path, cache_dir)
    return "\n".join(cell[0] for cell in cells)


def recognize_cells(image_path: Path, cache_dir: Path) -> list[tuple[str, float, float, float, float]]:
    if sys.platform == "darwin":
        return _vision_cells(image_path, cache_dir)
    return onnx_cells(image_path)


def onnx_cells(image_path: Path) -> list[tuple[str, float, float, float, float]]:
    try:
        result = _onnx_engine()(str(image_path))
    except OcrError:
        raise
    except Exception as exc:
        raise OcrError("本地图片识别没有跑起来") from exc
    texts = getattr(result, "txts", None)
    boxes = getattr(result, "boxes", None)
    if not texts or boxes is None:
        raise OcrError("没有识别出文字")
    cells: list[tuple[str, float, float, float, float]] = []
    for box, text in zip(boxes, texts):
        cleaned = unicodedata.normalize("NFKC", str(text)).strip()
        if not cleaned:
            continue
        xs = [float(point[0]) for point in box]
        ys = [float(point[1]) for point in box]
        cells.append((cleaned, min(xs), min(ys), max(xs) - min(xs), max(ys) - min(ys)))
    if not cells:
        raise OcrError("没有识别出文字")
    return cells


def _onnx_engine():
    global _ENGINE
    if _ENGINE is not None:
        return _ENGINE
    try:
        from rapidocr import RapidOCR
    except ImportError as exc:
        raise OcrError("没有安装本地图片识别") from exc
    _ENGINE = RapidOCR(params={"Global.log_level": "error"})
    return _ENGINE


def _vision_cells(image_path: Path, cache_dir: Path) -> list[tuple[str, float, float, float, float]]:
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
    cells = _cells(completed.stdout)
    if not cells:
        raise OcrError("没有识别出文字")
    return cells


def _cells(stdout: str) -> list[tuple[str, float, float, float, float]]:
    cells: list[tuple[str, float, float, float, float]] = []
    for index, line in enumerate(stdout.splitlines()):
        if not line.strip():
            continue
        parts = line.split("\t", 4)
        if len(parts) == 5:
            try:
                x, y, width, height = (float(part) for part in parts[:4])
            except ValueError:
                cells.append((line.strip(), 0.0, float(1000 - index), 1.0, 1.0))
                continue
            text = parts[4].strip()
            if text:
                cells.append((text, x, y, width, height))
            continue
        cells.append((line.strip(), 0.0, float(1000 - index), 1.0, 1.0))
    return cells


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
    if target.exists() and target.stat().st_mtime >= SOURCE.stat().st_mtime:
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
