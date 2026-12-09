from __future__ import annotations

from alembic import command
from alembic.config import Config

from app.config import Settings
from app.paths import bundle_root


def upgrade_database(settings: Settings) -> None:
    root = bundle_root()
    config = Config(str(root / "alembic.ini"))
    config.set_main_option("script_location", str(root / "alembic"))
    config.set_main_option("sqlalchemy.url", settings.database_url.replace("%", "%%"))
    command.upgrade(config, "head")
