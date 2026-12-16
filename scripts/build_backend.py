"""Build the onedir Python backend that the desktop package launches."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
HELPER = BACKEND / "build" / "bin" / "lifeos-vision-ocr"


def compile_vision() -> Path | None:
    if sys.platform != "darwin":
        return None
    source = BACKEND / "app" / "files" / "vision_ocr.swift"
    HELPER.parent.mkdir(parents=True, exist_ok=True)
    completed = subprocess.run(
        ["swiftc", str(source), "-o", str(HELPER)],
        check=False,
        capture_output=True,
        text=True,
    )
    if completed.returncode != 0 or not HELPER.is_file():
        detail = completed.stderr.strip() or "swiftc 没有产出 OCR 程序"
        raise SystemExit(detail)
    HELPER.chmod(0o755)
    return HELPER


def build() -> None:
    if sys.version_info < (3, 11):
        raise SystemExit("需要 Python 3.11。请使用 lifeos 环境，不要用系统 Python 3.9。")
    helper = compile_vision()
    from PyInstaller.__main__ import run

    args = [
        "--noconfirm",
        "--clean",
        "--onedir",
        "--name",
        "lifeos-backend",
        "--distpath",
        str(BACKEND / "dist"),
        "--workpath",
        str(BACKEND / "build" / "pyinstaller"),
        "--specpath",
        str(BACKEND / "build"),
        "--paths",
        str(BACKEND),
        "--collect-submodules",
        "app",
        "--collect-all",
        "uvicorn",
        "--collect-all",
        "alembic",
        "--collect-all",
        "pymupdf",
        "--exclude-module",
        "pytest",
        "--add-data",
        f"{BACKEND / 'alembic.ini'}{os.pathsep}.",
        "--add-data",
        f"{BACKEND / 'alembic'}{os.pathsep}alembic",
    ]
    if helper is not None:
        args.extend(["--add-data", f"{helper}{os.pathsep}bin"])
    if sys.platform == "win32":
        args.extend(["--collect-all", "rapidocr", "--collect-all", "onnxruntime"])
    args.append(str(BACKEND / "app" / "__main__.py"))
    run(args)
    executable = BACKEND / "dist" / "lifeos-backend" / ("lifeos-backend.exe" if sys.platform == "win32" else "lifeos-backend")
    if not executable.is_file():
        raise SystemExit(f"没有找到后端可执行文件：{executable}")
    if sys.platform != "win32":
        executable.chmod(0o755)


if __name__ == "__main__":
    build()
