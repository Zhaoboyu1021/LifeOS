from __future__ import annotations

from app.paths import bundle_root


def test_source_bundle_contains_alembic() -> None:
    root = bundle_root()
    assert (root / "alembic.ini").is_file()
    assert (root / "alembic" / "versions" / "0005_phase5.py").is_file()
