from __future__ import annotations

import sys
from pathlib import Path


def bundle_root() -> Path:
    """Directory that contains alembic.ini.

    A PyInstaller build extracts data files under sys._MEIPASS. Source checkouts
    keep them next to the backend package.
    """
    meipass = getattr(sys, "_MEIPASS", None)
    if isinstance(meipass, str) and meipass:
        return Path(meipass)
    return Path(__file__).resolve().parents[1]
