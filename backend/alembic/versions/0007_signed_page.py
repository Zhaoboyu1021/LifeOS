"""Allow longer page addresses for signed-in reads.

Revision ID: 0007_signed_page
Revises: 0006_repeat
Create Date: 2026-12-17
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0007_signed_page"
down_revision: str | None = "0006_repeat"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("information_sources") as batch:
        batch.alter_column(
            "endpoint",
            existing_type=sa.String(length=500),
            type_=sa.String(length=2000),
            existing_nullable=False,
        )
    with op.batch_alter_table("information_items") as batch:
        batch.alter_column(
            "canonical_url",
            existing_type=sa.String(length=500),
            type_=sa.String(length=2000),
            existing_nullable=True,
        )


def downgrade() -> None:
    with op.batch_alter_table("information_items") as batch:
        batch.alter_column(
            "canonical_url",
            existing_type=sa.String(length=2000),
            type_=sa.String(length=500),
            existing_nullable=True,
        )
    with op.batch_alter_table("information_sources") as batch:
        batch.alter_column(
            "endpoint",
            existing_type=sa.String(length=2000),
            type_=sa.String(length=500),
            existing_nullable=False,
        )
