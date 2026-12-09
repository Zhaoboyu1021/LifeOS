"""Calendar, todos, reminders, and job records.

Revision ID: 0002_phase2
Revises: 0001_phase1
Create Date: 2026-12-09
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0002_phase2"
down_revision: str | None = "0001_phase1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("calendar_events") as batch:
        batch.add_column(sa.Column("all_day", sa.Boolean(), nullable=False, server_default=sa.false()))
        batch.add_column(sa.Column("location", sa.String(length=200), nullable=True))
        batch.add_column(sa.Column("color", sa.String(length=16), nullable=True))
        batch.add_column(sa.Column("recurrence_rule", sa.String(length=64), nullable=True))
        batch.add_column(sa.Column("reminder_minutes", sa.Integer(), nullable=True))
        batch.add_column(sa.Column("origin", sa.String(length=32), nullable=False, server_default="user"))
        batch.add_column(sa.Column("dedup_key", sa.String(length=200), nullable=True))
        batch.add_column(sa.Column("source_label", sa.String(length=80), nullable=True))
        batch.add_column(sa.Column("notes", sa.Text(), nullable=True))
        batch.add_column(
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP"))
        )
        batch.add_column(
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP"))
        )
        batch.create_index("ix_events_profile_start", ["profile_id", "start_at"])
    op.create_index(
        "uq_event_dedup",
        "calendar_events",
        ["profile_id", "dedup_key"],
        unique=True,
        sqlite_where=sa.text("dedup_key IS NOT NULL"),
    )
    with op.batch_alter_table("todo_items") as batch:
        batch.add_column(sa.Column("parent_id", sa.String(length=36), nullable=True))
        batch.add_column(sa.Column("detail", sa.Text(), nullable=True))
        batch.add_column(sa.Column("priority", sa.String(length=16), nullable=False, server_default="medium"))
        batch.add_column(sa.Column("category", sa.String(length=40), nullable=True))
        batch.add_column(sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True))
        batch.add_column(sa.Column("calendar_event_id", sa.String(length=36), nullable=True))
        batch.add_column(sa.Column("information_item_id", sa.String(length=36), nullable=True))
        batch.add_column(
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP"))
        )
        batch.add_column(
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("CURRENT_TIMESTAMP"))
        )
        batch.create_foreign_key("fk_todo_parent", "todo_items", ["parent_id"], ["id"], ondelete="CASCADE")
        batch.create_foreign_key("fk_todo_event", "calendar_events", ["calendar_event_id"], ["id"], ondelete="SET NULL")
        batch.create_foreign_key(
            "fk_todo_info", "information_items", ["information_item_id"], ["id"], ondelete="SET NULL"
        )
        batch.create_index("ix_todos_profile_status_due", ["profile_id", "status", "due_at"])
    op.create_table(
        "reminders",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("profile_id", sa.String(length=36), sa.ForeignKey("user_profiles.id", ondelete="CASCADE"), nullable=True),
        sa.Column("target_type", sa.String(length=16), nullable=False),
        sa.Column("target_id", sa.String(length=36), nullable=False),
        sa.Column("fire_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("dedup_key", sa.String(length=220), nullable=False),
        sa.Column("delivered_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.UniqueConstraint("dedup_key", name="uq_reminder_dedup"),
    )
    op.create_table(
        "notifications",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("profile_id", sa.String(length=36), sa.ForeignKey("user_profiles.id", ondelete="CASCADE"), nullable=True),
        sa.Column("kind", sa.String(length=32), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("dedup_key", sa.String(length=220), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("shown_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("dedup_key", name="uq_notification_dedup"),
    )
    op.create_table(
        "scheduled_jobs",
        sa.Column("id", sa.String(length=64), primary_key=True),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column("next_run_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_run_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("status", sa.String(length=16), nullable=False),
    )
    op.create_table(
        "job_logs",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("job_id", sa.String(length=64), sa.ForeignKey("scheduled_jobs.id", ondelete="CASCADE"), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("message", sa.Text(), nullable=True),
    )


def downgrade() -> None:
    op.drop_table("job_logs")
    op.drop_table("scheduled_jobs")
    op.drop_table("notifications")
    op.drop_table("reminders")
    op.drop_index("uq_event_dedup", table_name="calendar_events")
    with op.batch_alter_table("todo_items") as batch:
        batch.drop_index("ix_todos_profile_status_due")
        batch.drop_constraint("fk_todo_info", type_="foreignkey")
        batch.drop_constraint("fk_todo_event", type_="foreignkey")
        batch.drop_constraint("fk_todo_parent", type_="foreignkey")
        batch.drop_column("updated_at")
        batch.drop_column("created_at")
        batch.drop_column("information_item_id")
        batch.drop_column("calendar_event_id")
        batch.drop_column("completed_at")
        batch.drop_column("category")
        batch.drop_column("priority")
        batch.drop_column("detail")
        batch.drop_column("parent_id")
    with op.batch_alter_table("calendar_events") as batch:
        batch.drop_index("ix_events_profile_start")
        batch.drop_column("updated_at")
        batch.drop_column("created_at")
        batch.drop_column("notes")
        batch.drop_column("source_label")
        batch.drop_column("dedup_key")
        batch.drop_column("origin")
        batch.drop_column("reminder_minutes")
        batch.drop_column("recurrence_rule")
        batch.drop_column("color")
        batch.drop_column("location")
        batch.drop_column("all_day")
