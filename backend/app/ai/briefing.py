from __future__ import annotations

from datetime import datetime, timedelta, timezone

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.models import AppSetting, CalendarEvent, InformationItem, TodoItem, utcnow
from app.recurrence import as_utc, expand_occurrences, ranges_overlap

BRIEFING_KEY = "daily_briefing"


def build_briefing(db: Session) -> str | None:
    start, end, _horizon = _local_bounds()
    lines: list[str] = []
    courses: list[str] = []
    for row in db.scalars(select(CalendarEvent).where(CalendarEvent.status == "confirmed")).all():
        if row.event_type not in {"course", "exam"}:
            continue
        for occ_start, occ_end in expand_occurrences(row.start_at, row.end_at, row.recurrence_rule, start, end):
            finish = occ_end or (occ_start + timedelta(hours=1))
            if ranges_overlap(occ_start, finish, start, end):
                courses.append(row.title)
                break
    if courses:
        lines.append("今天的课程或考试：" + "、".join(courses) + "。")
    todos = [
        row.title
        for row in db.scalars(select(TodoItem).where(TodoItem.status == "open").order_by(TodoItem.created_at).limit(5)).all()
    ]
    if todos:
        lines.append("未完成待办：" + "、".join(todos) + "。")
    infos = [
        row.title
        for row in db.scalars(
            select(InformationItem)
            .where(or_(InformationItem.feedback.is_(None), InformationItem.feedback != "not_interested"))
            .order_by(InformationItem.fetched_at.desc())
            .limit(3)
        ).all()
    ]
    if infos:
        lines.append("新资讯：" + "、".join(infos) + "。")
    if not lines:
        return None
    return "".join(lines)


def store_briefing(db: Session) -> str:
    text = build_briefing(db)
    now = utcnow()
    row = db.get(AppSetting, BRIEFING_KEY)
    value = {"text": text, "generated_at": now.isoformat()}
    if row is None:
        db.add(AppSetting(key=BRIEFING_KEY, value=value, updated_at=now))
    else:
        row.value = value
        row.updated_at = now
    db.commit()
    return "已根据本机记录生成简报" if text else "没有可汇总的记录"


def _local_bounds() -> tuple[datetime, datetime, datetime]:
    local_now = datetime.now().astimezone()
    start = local_now.replace(hour=0, minute=0, second=0, microsecond=0)
    end = start + timedelta(days=1)
    horizon = start + timedelta(days=7)
    return start.astimezone(timezone.utc), end.astimezone(timezone.utc), horizon.astimezone(timezone.utc)
