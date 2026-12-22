from __future__ import annotations

from datetime import datetime, timedelta, timezone
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.calendar_service import create_event, find_conflicts, to_event_out
from app.errors import ApiError
from app.models import CalendarEvent, TodoItem, UserProfile, utcnow
from app.recurrence import RULES, as_utc, next_occurrence
from app.reminders import clear_pending_reminders, sync_event_reminder, sync_todo_reminder
from app.schemas import EventIn, TodoCalendarOut, TodoCalendarSyncOut, TodoDetail, TodoIn
from app.system_calendar import push_one

PRIORITY_RANK = {"high": 0, "medium": 1, "low": 2}
CATEGORY_EVENT_TYPES = {
    "作业": "assignment",
    "课程": "course",
    "考试": "exam",
    "竞赛": "competition",
    "科研": "research",
    "实习": "internship",
}


def _profile_id(db: Session) -> str | None:
    return db.scalar(select(UserProfile.id).order_by(UserProfile.created_at))


def to_todo_detail(todo: TodoItem) -> TodoDetail:
    return TodoDetail(
        id=todo.id,
        title=todo.title,
        detail=todo.detail,
        priority=todo.priority,  # type: ignore[arg-type]
        category=todo.category,
        due_at=as_utc(todo.due_at) if todo.due_at else None,
        status=todo.status,  # type: ignore[arg-type]
        parent_id=todo.parent_id,
        completed_at=as_utc(todo.completed_at) if todo.completed_at else None,
        calendar_event_id=todo.calendar_event_id,
        recurrence_rule=todo.recurrence_rule if todo.recurrence_rule in RULES else None,  # type: ignore[arg-type]
        created_at=as_utc(todo.created_at),
        updated_at=as_utc(todo.updated_at),
    )


def _require(db: Session, todo_id: str) -> TodoItem:
    todo = db.get(TodoItem, todo_id)
    if todo is None:
        raise ApiError(404, "not_found", "没有这条待办")
    return todo


def _descendant_ids(db: Session, root_id: str) -> list[str]:
    ids = [root_id]
    frontier = [root_id]
    while frontier:
        children = list(db.scalars(select(TodoItem.id).where(TodoItem.parent_id.in_(frontier))).all())
        frontier = [child for child in children if child not in ids]
        ids.extend(frontier)
    return ids


def _apply(todo: TodoItem, payload: TodoIn, db: Session) -> None:
    if payload.parent_id:
        parent = db.get(TodoItem, payload.parent_id)
        if parent is None:
            raise ApiError(422, "validation_error", "上级待办不存在")
        if payload.parent_id in _descendant_ids(db, todo.id):
            raise ApiError(422, "validation_error", "子任务不能指向自己的下级")
    if payload.calendar_event_id and db.get(CalendarEvent, payload.calendar_event_id) is None:
        raise ApiError(422, "validation_error", "关联的日程不存在")
    todo.title = payload.title.strip()
    todo.detail = payload.detail.strip() if payload.detail else None
    todo.priority = payload.priority
    todo.category = payload.category.strip() if payload.category else None
    todo.due_at = as_utc(payload.due_at) if payload.due_at else None
    todo.parent_id = payload.parent_id
    todo.calendar_event_id = payload.calendar_event_id
    todo.recurrence_rule = payload.recurrence_rule if payload.recurrence_rule in RULES else None
    todo.status = payload.status
    if payload.status == "done":
        todo.completed_at = todo.completed_at or utcnow()
    else:
        todo.completed_at = None
    todo.updated_at = utcnow()


def list_todos(db: Session, query: str | None, status: str | None) -> list[TodoDetail]:
    stmt = select(TodoItem)
    if status:
        stmt = stmt.where(TodoItem.status == status)
    if query and query.strip():
        stmt = stmt.where(TodoItem.title.contains(query.strip()))
    rows = list(db.scalars(stmt).all())
    distant = datetime.max.replace(tzinfo=timezone.utc)
    rows.sort(
        key=lambda row: (
            PRIORITY_RANK.get(row.priority, 1),
            as_utc(row.due_at) if row.due_at else distant,
            row.title,
        )
    )
    return [to_todo_detail(row) for row in rows]


def create_todo(db: Session, payload: TodoIn) -> TodoDetail:
    todo = TodoItem(
        id=str(uuid4()),
        profile_id=_profile_id(db),
        title=payload.title.strip(),
        status=payload.status,
        created_at=utcnow(),
        updated_at=utcnow(),
    )
    _apply(todo, payload, db)
    db.add(todo)
    db.flush()
    sync_todo_reminder(db, todo)
    db.commit()
    db.refresh(todo)
    return to_todo_detail(todo)


def update_todo(db: Session, todo_id: str, payload: TodoIn) -> TodoDetail:
    todo = _require(db, todo_id)
    _apply(todo, payload, db)
    sync_todo_reminder(db, todo)
    db.commit()
    db.refresh(todo)
    return to_todo_detail(todo)


def delete_todo(db: Session, todo_id: str) -> None:
    todo = _require(db, todo_id)
    ids = _descendant_ids(db, todo.id)
    clear_pending_reminders(db, "todo", ids)
    db.delete(todo)
    db.commit()


def complete_todo(db: Session, todo_id: str, done: bool) -> TodoDetail:
    todo = _require(db, todo_id)
    if done and todo.recurrence_rule in RULES and todo.due_at is not None:
        todo.due_at = next_occurrence(todo.due_at, todo.recurrence_rule)
        todo.status = "open"
        todo.completed_at = None
    else:
        todo.status = "done" if done else "open"
        todo.completed_at = utcnow() if done else None
    todo.updated_at = utcnow()
    sync_todo_reminder(db, todo)
    db.commit()
    db.refresh(todo)
    return to_todo_detail(todo)


def add_todo_to_calendar(db: Session, todo_id: str) -> TodoCalendarOut:
    todo = _require(db, todo_id)
    if todo.due_at is None:
        raise ApiError(422, "validation_error", "这条待办还没有截止时间，先补上截止时间再加入日历。")
    existing = db.get(CalendarEvent, todo.calendar_event_id) if todo.calendar_event_id else None
    if existing is not None:
        conflicts = find_conflicts(db, existing.start_at, existing.end_at, existing.recurrence_rule, existing.id)
        return TodoCalendarOut(todo=to_todo_detail(todo), event=to_event_out(existing), conflicts=conflicts)
    start = as_utc(todo.due_at)
    mutation = create_event(
        db,
        EventIn(
            title=todo.title,
            event_type=_event_type(todo.category),
            start_at=start,
            end_at=start + timedelta(hours=1),
            recurrence_rule=todo.recurrence_rule if todo.recurrence_rule in RULES else None,  # type: ignore[arg-type]
            reminder_minutes=None,
            origin="user",
            status="confirmed",
            notes=todo.detail,
        ),
        sync_system=False,
    )
    todo.calendar_event_id = mutation.event.id
    todo.updated_at = utcnow()
    db.commit()
    db.refresh(todo)
    return TodoCalendarOut(todo=to_todo_detail(todo), event=mutation.event, conflicts=mutation.conflicts)


def sync_todo_calendar(db: Session, todo_id: str, target: str) -> TodoCalendarSyncOut:
    todo = _require(db, todo_id)
    if not todo.calendar_event_id:
        raise ApiError(422, "validation_error", "这条待办还没有加入日历。")
    event = db.get(CalendarEvent, todo.calendar_event_id)
    if event is None:
        raise ApiError(422, "validation_error", "这条待办还没有加入日历。")
    if target == "reminder":
        event.reminder_minutes = 0
        event.updated_at = utcnow()
        sync_event_reminder(db, event)
        db.commit()
        return TodoCalendarSyncOut(status="reminded", message="已加上本地提醒。")
    problem = push_one(db, event.id)
    if problem:
        raise ApiError(422, "validation_error", problem)
    return TodoCalendarSyncOut(status="synced", message="已同步到系统日历。")


def _event_type(category: str | None) -> str:
    if not category:
        return "personal"
    return CATEGORY_EVENT_TYPES.get(category.strip(), "personal")
