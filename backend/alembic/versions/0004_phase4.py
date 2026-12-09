"""Information sources, competitions, and research papers.

Revision ID: 0004_phase4
Revises: 0003_phase3
Create Date: 2026-12-09
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0004_phase4"
down_revision: str | None = "0003_phase3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "information_sources",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("source_type", sa.String(length=32), nullable=False),
        sa.Column("endpoint", sa.String(length=500), nullable=False),
        sa.Column("config", sa.JSON(), nullable=False),
        sa.Column("credibility", sa.String(length=16), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("fetch_interval_minutes", sa.Integer(), nullable=False),
        sa.Column("category", sa.String(length=64), nullable=False),
        sa.Column("last_fetched_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_status", sa.String(length=16), nullable=True),
        sa.Column("last_error", sa.Text(), nullable=True),
    )
    with op.batch_alter_table("information_items") as batch:
        batch.add_column(sa.Column("source_id", sa.String(length=36), nullable=True))
        batch.add_column(sa.Column("external_id", sa.String(length=300), nullable=True))
        batch.add_column(sa.Column("canonical_url", sa.String(length=500), nullable=True))
        batch.add_column(sa.Column("content_hash", sa.String(length=64), nullable=True))
        batch.add_column(sa.Column("recommendation_reason", sa.Text(), nullable=True))
        batch.add_column(sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True))
        batch.add_column(sa.Column("credibility", sa.String(length=16), nullable=False, server_default="unknown"))
        batch.add_column(sa.Column("time_status", sa.String(length=16), nullable=False, server_default="unconfirmed"))
        batch.add_column(sa.Column("read_at", sa.DateTime(timezone=True), nullable=True))
        batch.add_column(sa.Column("feedback", sa.String(length=32), nullable=True))
        batch.create_foreign_key(
            "fk_item_source",
            "information_sources",
            ["source_id"],
            ["id"],
            ondelete="CASCADE",
        )
        batch.create_index("uq_item_source_external", ["source_id", "external_id"], unique=True)
        batch.create_index("ix_item_content_hash", ["content_hash"])
    op.create_table(
        "competitions",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("information_item_id", sa.String(length=36), nullable=False),
        sa.Column("name", sa.String(length=300), nullable=False),
        sa.Column("organizer", sa.String(length=200), nullable=True),
        sa.Column("contest_category", sa.String(length=80), nullable=True),
        sa.Column("level", sa.String(length=80), nullable=True),
        sa.Column("majors", sa.String(length=200), nullable=True),
        sa.Column("eligibility", sa.Text(), nullable=True),
        sa.Column("registration_start", sa.DateTime(timezone=True), nullable=True),
        sa.Column("registration_deadline", sa.DateTime(timezone=True), nullable=True),
        sa.Column("event_start", sa.DateTime(timezone=True), nullable=True),
        sa.Column("event_end", sa.DateTime(timezone=True), nullable=True),
        sa.Column("location", sa.String(length=200), nullable=True),
        sa.Column("participation_mode", sa.String(length=80), nullable=True),
        sa.Column("official_url", sa.String(length=500), nullable=True),
        sa.Column("source_name", sa.String(length=120), nullable=True),
        sa.Column("source_url", sa.String(length=500), nullable=True),
        sa.Column("summary", sa.Text(), nullable=True),
        sa.Column("field_status", sa.JSON(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["information_item_id"], ["information_items.id"], ondelete="CASCADE"),
        sa.UniqueConstraint("information_item_id"),
    )
    op.create_table(
        "research_papers",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("information_item_id", sa.String(length=36), nullable=False),
        sa.Column("title", sa.String(length=300), nullable=False),
        sa.Column("authors", sa.Text(), nullable=True),
        sa.Column("abstract", sa.Text(), nullable=True),
        sa.Column("chinese_summary", sa.Text(), nullable=True),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("direction", sa.String(length=80), nullable=True),
        sa.Column("url", sa.String(length=500), nullable=True),
        sa.Column("recommendation_reason", sa.Text(), nullable=True),
        sa.Column("arxiv_id", sa.String(length=40), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["information_item_id"], ["information_items.id"], ondelete="CASCADE"),
        sa.UniqueConstraint("information_item_id"),
    )
    op.create_index(
        "uq_paper_arxiv",
        "research_papers",
        ["arxiv_id"],
        unique=True,
        sqlite_where=sa.text("arxiv_id IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("uq_paper_arxiv", table_name="research_papers")
    op.drop_table("research_papers")
    op.drop_table("competitions")
    with op.batch_alter_table("information_items") as batch:
        batch.drop_index("ix_item_content_hash")
        batch.drop_index("uq_item_source_external")
        batch.drop_constraint("fk_item_source", type_="foreignkey")
        for name in (
            "feedback",
            "read_at",
            "time_status",
            "credibility",
            "updated_at",
            "recommendation_reason",
            "content_hash",
            "canonical_url",
            "external_id",
            "source_id",
        ):
            batch.drop_column(name)
    op.drop_table("information_sources")
