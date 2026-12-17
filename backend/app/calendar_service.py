from __future__ import annotations

import re
from datetime import datetime, timedelta
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.errors import ApiError
from app.models import CalendarEvent, UserProfile, utcnow
from app.recurrence import as_utc, expand_occurrences, ranges_overlap
from app.reminders import clear_pending_reminders, sync_event_reminder
from app.schemas import ConflictOut, EventIn, EventMutation, EventOut, OccurrenceOut
from app.system_calendar import push_event, remove_pushed

EVENT_TYPES = frozenset({"course", "exam", "assignment", "competition", "research", "internship", "personal"})
DEFAULT_COLORS = {
    "course": "#007aff",
    "exam": "#ff3b30",
    "assignment": "#ff9500",
    "competition": "#af52de",
    "research": "#34c759",
    "internship": "#5ac8fa",
    "personal": "#8e8e93",
}
COLOR_PATTERN = re.compile(r"^#[0-9a-fA-F]{6}$")


def _profile_id(db: Session) -> str | None:
    return db.scalar(select(UserProfile.id).order_by(UserProfile.created_at))


def _duration(event: CalendarEvent) -> timedelta:
    start = as_utc(event.start_at)
    end = as_utc(event.end_at) if event.end_at else None
    if end and end > start:
        return end - start
    return timedelta(hours=1)


def to_event_out(event: CalendarEvent) -> EventOut:
    return EventOut(
        id=event.id,
        title=event.title,
        event_type=event.event_type,  # type: ignore[arg-type]
        start_at=as_utc(event.start_at),
        end_at=as_utc(event.end_at) if event.end_at else None,
        all_day=event.all_day,
        location=event.location,
        color=event.color,
        recurrence_rule=event.recurrence_rule,  # type: ignore[arg-type]
        reminder_minutes=event.reminder_minutes,  # type: ignore[arg-type]
        origin=event.origin,  # type: ignore[arg-type]
        status=event.status,  # type: ignore[arg-type]
        source_label=event.source_label,
        notes=event.notes,
    )


def _require(db: Session, event_id: str) -> CalendarEvent:
    event = db.get(CalendarEvent, event_id)
    if event is None:
        raise ApiError(404, "not_found", "没有这条日程")
    return event


def _normalize_color(event_type: str, color: str | None) -> str:
    if color is None:
        return DEFAULT_COLORS[event_type]
    if COLOR_PATTERN.fullmatch(color) is None:
        raise ApiError(422, "validation_error", "颜色需要是 #RRGGBB")
    return color


def _apply(event: CalendarEvent, payload: EventIn) -> None:
    start = as_utc(payload.start_at)
    end = as_utc(payload.end_at) if payload.end_at else None
    if payload.all_day and end is None:
        end = start + timedelta(days=1)
    if end is not None and end <= start:
        raise ApiError(422, "validation_error", "结束时间必须晚于开始时间")
    event.title = payload.title.strip()
    event.event_type = payload.event_type
    event.start_at = start
    event.end_at = end
    event.all_day = payload.all_day
    event.location = payload.location.strip() if payload.location else None
    event.color = _normalize_color(payload.event_type, payload.color)
    event.recurrence_rule = payload.recurrence_rule
    event.reminder_minutes = payload.reminder_minutes
    event.origin = payload.origin
    event.status = payload.status
    event.source_label = payload.source_label.strip() if payload.source_label else None
    event.notes = payload.notes.strip() if payload.notes else None
    event.updated_at = utcnow()


def find_conflicts(
    db: Session,
    start_at: datetime,
    end_at: datetime | None,
    rule: str | None,
    ignore_id: str | None,
) -> list[ConflictOut]:
    start = as_utc(start_at)
    end = as_utc(end_at) if end_at else None
    duration = (end - start) if end and end > start else timedelta(hours=1)
    window_end = start + timedelta(days=370)
    proposed = expand_occurrences(start, end, rule, start, window_end, limit=120)
    if not proposed:
        proposed = [(start, end)]
    others = db.scalars(select(CalendarEvent).where(CalendarEvent.status == "confirmed")).all()
    found: list[ConflictOut] = []
    for other in others:
        if other.id == ignore_id:
            continue
        other_start = as_utc(other.start_at)
        occurrences = expand_occurrences(
            other.start_at,
            other.end_at,
            other.recurrence_rule,
            start - timedelta(days=1),
            window_end,
            limit=120,
        )
        if not occurrences and other.recurrence_rule is None:
            occurrences = [(other_start, as_utc(other.end_at) if other.end_at else None)]
        for proposed_start, proposed_end in proposed:
            proposed_finish = proposed_end or (proposed_start + duration)
            for other_occ_start, other_occ_end in occurrences:
                other_finish = other_occ_end or (other_occ_start + _duration(other))
                if ranges_overlap(proposed_start, proposed_finish, other_occ_start, other_finish):
                    found.append(
                        ConflictOut(
                            event_id=other.id,
                            title=other.title,
                            start_at=other_occ_start,
                            end_at=other_occ_end,
                        )
                    )
                    break
            else:
                continue
            break
        if len(found) >= 8:
            break
    return found


def list_occurrences(
    db: Session,
    start: datetime | None,
    end: datetime | None,
    query: str | None,
    status: str | None,
) -> list[OccurrenceOut]:
    stmt = select(CalendarEvent).order_by(CalendarEvent.start_at)
    if status:
        stmt = stmt.where(CalendarEvent.status == status)
    if query and query.strip():
        stmt = stmt.where(CalendarEvent.title.contains(query.strip()))
    rows = db.scalars(stmt).all()
    items: list[OccurrenceOut] = []
    for row in rows:
        if start is not None and end is not None:
            pairs = expand_occurrences(row.start_at, row.end_at, row.recurrence_rule, start, end)
        else:
            pairs = [(as_utc(row.start_at), as_utc(row.end_at) if row.end_at else None)]
        for occ_start, occ_end in pairs:
            items.append(
                OccurrenceOut(
                    event_id=row.id,
                    title=row.title,
                    event_type=row.event_type,  # type: ignore[arg-type]
                    start_at=occ_start,
                    end_at=occ_end,
                    all_day=row.all_day,
                    color=row.color,
                    status=row.status,  # type: ignore[arg-type]
                    recurrence_rule=row.recurrence_rule,  # type: ignore[arg-type]
                )
            )
    items.sort(key=lambda item: item.start_at)
    return items


def create_event(db: Session, payload: EventIn, *, dedup_key: str | None = None, sync_system: bool = True) -> EventMutation:
    event = CalendarEvent(
        id=str(uuid4()),
        profile_id=_profile_id(db),
        event_type=payload.event_type,
        title=payload.title.strip(),
        start_at=as_utc(payload.start_at),
        end_at=None,
        status=payload.status,
        created_at=utcnow(),
        updated_at=utcnow(),
    )
    _apply(event, payload)
    event.dedup_key = dedup_key
    db.add(event)
    sync_event_reminder(db, event)
    db.commit()
    db.refresh(event)
    if not sync_system:
        return _without_system_sync(db, event)
    return _mutation(db, event)


def update_event(db: Session, event_id: str, payload: EventIn, *, sync_system: bool = True) -> EventMutation:
    event = _require(db, event_id)
    _apply(event, payload)
    sync_event_reminder(db, event)
    db.commit()
    db.refresh(event)
    if not sync_system:
        return _without_system_sync(db, event)
    return _mutation(db, event)


def delete_event(db: Session, event_id: str) -> str | None:
    event = _require(db, event_id)
    removed_id = event.id
    clear_pending_reminders(db, "event", [event.id])
    db.delete(event)
    db.commit()
    return remove_pushed(db, removed_id)


def read_event(db: Session, event_id: str) -> EventOut:
    return to_event_out(_require(db, event_id))


def confirm_event(db: Session, event_id: str) -> EventMutation:
    event = _require(db, event_id)
    event.status = "confirmed"
    event.updated_at = utcnow()
    sync_event_reminder(db, event)
    db.commit()
    db.refresh(event)
    return _mutation(db, event)


def _without_system_sync(db: Session, event: CalendarEvent) -> EventMutation:
    conflicts = find_conflicts(db, event.start_at, event.end_at, event.recurrence_rule, event.id)
    return EventMutation(event=to_event_out(event), conflicts=conflicts, sync_error=None)


def _mutation(db: Session, event: CalendarEvent) -> EventMutation:
    conflicts = find_conflicts(db, event.start_at, event.end_at, event.recurrence_rule, event.id)
    return EventMutation(event=to_event_out(event), conflicts=conflicts, sync_error=push_event(db, event))
