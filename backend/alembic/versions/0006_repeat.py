"""Repeat rules for imported candidates and todos.

Revision ID: 0006_repeat
Revises: 0005_phase5
Create Date: 2026-12-10
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0006_repeat"
down_revision: str | None = "0005_phase5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("extracted_events") as batch:
        batch.add_column(sa.Column("recurrence_rule", sa.String(length=64), nullable=True))
    with op.batch_alter_table("todo_items") as batch:
        batch.add_column(sa.Column("recurrence_rule", sa.String(length=64), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("todo_items") as batch:
        batch.drop_column("recurrence_rule")
    with op.batch_alter_table("extracted_events") as batch:
        batch.drop_column("recurrence_rule")
