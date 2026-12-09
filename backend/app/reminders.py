from __future__ import annotations

from datetime import datetime, timedelta, timezone
from uuid import uuid4

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.errors import ApiError
from app.models import CalendarEvent, Notification, Reminder, TodoItem, utcnow
from app.recurrence import as_utc, expand_occurrences
from app.schemas import NotificationOut


def _notification_exists(db: Session, dedup_key: str) -> bool:
    return db.scalar(select(Notification.id).where(Notification.dedup_key == dedup_key)) is not None


def _key_taken(db: Session, dedup_key: str) -> bool:
    reminder = db.scalar(select(Reminder.id).where(Reminder.dedup_key == dedup_key))
    if reminder is not None:
        return True
    return _notification_exists(db, dedup_key)


def sync_event_reminder(db: Session, event: CalendarEvent) -> None:
    db.execute(
        delete(Reminder).where(
            Reminder.target_type == "event",
            Reminder.target_id == event.id,
            Reminder.status == "pending",
        )
    )
    db.flush()
    if event.status != "confirmed" or event.reminder_minutes is None:
        return
    now = utcnow()
    lookback = now - timedelta(days=7)
    event_start = as_utc(event.start_at)
    window_start = event_start if event_start > lookback else lookback
    occurrences = expand_occurrences(
        event.start_at,
        event.end_at,
        event.recurrence_rule,
        window_start,
        now + timedelta(days=370),
    )
    fresh: list[tuple[datetime, str]] = []
    for occ_start, _occ_end in occurrences:
        fire_at = occ_start - timedelta(minutes=event.reminder_minutes)
        dedup_key = f"event:{event.id}:{fire_at.isoformat()}"
        if not _key_taken(db, dedup_key):
            fresh.append((fire_at, dedup_key))
    if not fresh:
        return
    past = [item for item in fresh if item[0] < now]
    if past:
        for fire_at, dedup_key in past[:-1]:
            db.add(
                Reminder(
                    id=str(uuid4()),
                    profile_id=event.profile_id,
                    target_type="event",
                    target_id=event.id,
                    fire_at=fire_at,
                    status="dismissed",
                    dedup_key=dedup_key,
                )
            )
        fire_at, dedup_key = past[-1]
    else:
        fire_at, dedup_key = next(item for item in fresh if item[0] >= now)
    db.add(
        Reminder(
            id=str(uuid4()),
            profile_id=event.profile_id,
            target_type="event",
            target_id=event.id,
            fire_at=fire_at,
            status="pending",
            dedup_key=dedup_key,
        )
    )


def sync_todo_reminder(db: Session, todo: TodoItem) -> None:
    db.execute(
        delete(Reminder).where(
            Reminder.target_type == "todo",
            Reminder.target_id == todo.id,
            Reminder.status == "pending",
        )
    )
    db.flush()
    if todo.status != "open" or todo.due_at is None:
        return
    fire_at = as_utc(todo.due_at)
    dedup_key = f"todo:{todo.id}:{fire_at.isoformat()}"
    if _key_taken(db, dedup_key):
        return
    db.add(
        Reminder(
            id=str(uuid4()),
            profile_id=todo.profile_id,
            target_type="todo",
            target_id=todo.id,
            fire_at=fire_at,
            status="pending",
            dedup_key=dedup_key,
        )
    )


def clear_pending_reminders(db: Session, target_type: str, target_ids: list[str]) -> None:
    if not target_ids:
        return
    db.execute(
        delete(Reminder).where(
            Reminder.target_type == target_type,
            Reminder.target_id.in_(target_ids),
            Reminder.status == "pending",
        )
    )


def _notification_copy(db: Session, reminder: Reminder) -> tuple[str, str, str]:
    if reminder.target_type == "event":
        event = db.get(CalendarEvent, reminder.target_id)
        title = event.title if event else "日程"
        return "event", "日程提醒", f"{title} 到了提醒时间"
    todo = db.get(TodoItem, reminder.target_id)
    title = todo.title if todo else "待办"
    return "todo", "待办到期", title


def list_notifications(db: Session, status: str | None) -> list[NotificationOut]:
    stmt = select(Notification).order_by(Notification.created_at.desc()).limit(50)
    if status:
        stmt = stmt.where(Notification.status == status)
    rows = db.scalars(stmt).all()
    return [
        NotificationOut(
            id=row.id,
            kind=row.kind,
            title=row.title,
            body=row.body,
            status=row.status,
            created_at=row.created_at,
        )
        for row in rows
    ]


def mark_notification_shown(db: Session, notification_id: str) -> NotificationOut:
    row = db.get(Notification, notification_id)
    if row is None:
        raise ApiError(404, "not_found", "没有这条通知")
    if row.status == "pending":
        row.status = "shown"
        row.shown_at = utcnow()
        db.commit()
        db.refresh(row)
    return NotificationOut(
        id=row.id,
        kind=row.kind,
        title=row.title,
        body=row.body,
        status=row.status,
        created_at=row.created_at,
    )


def deliver_due(db: Session) -> int:
    now = datetime.now(timezone.utc)
    pending = db.scalars(select(Reminder).where(Reminder.status == "pending", Reminder.fire_at <= now)).all()
    created = 0
    for reminder in pending:
        kind, title, body = _notification_copy(db, reminder)
        if not _notification_exists(db, reminder.dedup_key):
            db.add(
                Notification(
                    id=str(uuid4()),
                    profile_id=reminder.profile_id,
                    kind=kind,
                    title=title,
                    body=body,
                    dedup_key=reminder.dedup_key,
                    status="pending",
                    created_at=now,
                )
            )
            created += 1
        reminder.status = "delivered"
        reminder.delivered_at = now
        db.flush()
        if reminder.target_type == "event":
            event = db.get(CalendarEvent, reminder.target_id)
            if event is not None:
                sync_event_reminder(db, event)
    db.commit()
    return created
