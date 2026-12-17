from __future__ import annotations

import re
import unicodedata
from datetime import date, datetime, time, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.calendar_service import create_event
from app.config import Settings
from app.errors import ApiError
from app.files.service import confirm_import, list_candidates, upload_document
from app.models import Conversation, ConversationMessage, ImportRecord, utcnow
from app.schemas import EventIn, TodoIn
from app.system_calendar import push_one
from app.todo_service import create_todo

_QUESTION = ("什么", "哪些", "吗", "？", "?")
_DAY = r"[一二三四五六日天1-7]"
_DATE = re.compile(
    rf"(?P<next>下个?(?:周|星期|礼拜))(?P<next_day>{_DAY})"
    rf"|(?P<this>(?:这个?|本)(?:周|星期|礼拜))(?P<this_day>{_DAY})"
    rf"|(?P<plain>周|星期|礼拜)(?P<plain_day>{_DAY})"
    r"|(?P<rel>今天|明天|后天)"
)
_RANGE_LINK = r"(?:到|至|—|–|-|~|～)"
_PERIOD_RANGE = re.compile(
    rf"(?P<period>上午|早上|下午|晚上|中午)\s*(?P<h>\d{{1,2}})\s*点\s*(?P<m>\d{{1,2}})?\s*分?\s*{_RANGE_LINK}\s*"
    rf"(?P<h2>\d{{1,2}})\s*点\s*(?P<m2>\d{{1,2}})?\s*分?"
)
_PERIOD = re.compile(r"(?P<period>上午|早上|下午|晚上|中午)\s*(?P<h>\d{1,2})\s*点\s*(?P<m>\d{1,2})?\s*分?")
_CLOCK_RANGE = re.compile(
    rf"(?<!\d)(?P<h>\d{{1,2}})\s*[:：]\s*(?P<m>\d{{2}})\s*{_RANGE_LINK}\s*(?P<h2>\d{{1,2}})\s*[:：]\s*(?P<m2>\d{{2}})(?!\d)"
)
_CLOCK = re.compile(r"(?<!\d)(?P<h>\d{1,2})\s*[:：]\s*(?P<m>\d{2})(?!\d)")
_BARE_RANGE = re.compile(
    rf"(?<!\d)(?P<h>\d{{1,2}})\s*点\s*(?P<m>\d{{1,2}})?\s*分?\s*{_RANGE_LINK}\s*(?P<h2>\d{{1,2}})\s*点\s*(?P<m2>\d{{1,2}})?\s*分?"
)
_BARE = re.compile(r"(?<!\d)(?P<h>\d{1,2})\s*点\s*(?P<m>\d{1,2})?\s*分?")
_WEEKDAY = {
    "一": 0,
    "二": 1,
    "三": 2,
    "四": 3,
    "五": 4,
    "六": 5,
    "日": 6,
    "天": 6,
    "1": 0,
    "2": 1,
    "3": 2,
    "4": 3,
    "5": 4,
    "6": 5,
    "7": 6,
}
_FILLER = (
    "放进日历",
    "放入日历",
    "写入日历",
    "加到日历",
    "记到日历",
    "放进日程",
    "写入日程",
    "放进待办",
    "放入待办",
    "写入待办",
    "加到待办",
    "记到待办",
    "帮我",
    "请你",
    "请把",
    "请",
    "一下",
)


def _today() -> date:
    return datetime.now().astimezone().date()


def choices_for(waiting: str) -> list[dict[str, str]]:
    if waiting == "period":
        return [{"id": "morning", "label": "上午"}, {"id": "afternoon", "label": "下午"}]
    if waiting == "target":
        return [{"id": "calendar", "label": "写入日历"}, {"id": "todo", "label": "写入待办"}]
    if waiting == "sync":
        return [{"id": "sync", "label": "同步到系统日历"}, {"id": "skip", "label": "不同步"}]
    return []


def placement_view(message: ConversationMessage) -> dict | None:
    raw = message.sources if isinstance(message.sources, dict) else {}
    choice = raw.get("place_choice")
    if not isinstance(choice, dict) or choice.get("resolved") is True:
        return None
    waiting = str(choice.get("awaiting") or "")
    options = choices_for(waiting)
    if not options:
        return None
    return {
        "message_id": message.id,
        "summary": str(choice.get("summary") or message.content),
        "choices": options,
        "multiple": waiting == "target",
    }


def reply_for_text(db: Session, conversation: Conversation, text: str) -> dict | None:
    pending = _pending(db, conversation.id)
    if pending is not None:
        picked = _short_choice(text, str(pending[1].get("awaiting") or ""))
        if picked is not None:
            return _apply(db, conversation, pending[0], pending[1], picked)
    draft = _note(text, _today())
    if draft is None:
        return None
    return _offer_or_write(db, conversation, draft)


def reply_for_file(db: Session, settings: Settings, conversation: Conversation, text: str, filename: str, data: bytes) -> dict:
    instruction = text.strip()
    label = filename or "上传的文件"
    user_line = f"（附上 {label}）{instruction}".strip()
    _add_user(db, conversation, user_line[:4000])
    try:
        document = upload_document(db, settings, label, data, "local")
    except ApiError as exc:
        return _answer(db, conversation, exc.message, None)
    record = db.scalar(select(ImportRecord).where(ImportRecord.document_id == document.id))
    rows = [row for row in list_candidates(db, document.id) if row.selected and not row.duplicate_of]
    if document.status == "failed" or not rows or record is None:
        reason = document.error_message or "没有识别出可以写入的安排"
        return _answer(db, conversation, f"「{label}」{reason}。没有写入日历或待办。", None)
    listed = "、".join(_row_label(row) for row in rows[:8])
    targets = _targets(instruction)
    summary = f"从「{label}」读出：{listed}。"
    draft = {
        "kind": "file",
        "import_id": record.id,
        "targets": targets,
        "summary": summary,
        "awaiting": None,
    }
    if not targets:
        draft["summary"] = f"{summary}可以写入日历、待办，或两个都写。"
        draft["awaiting"] = "target"
        return _answer(db, conversation, draft["summary"], draft)
    try:
        return _finish_targets(db, conversation, None, draft, targets)
    except ApiError as exc:
        return _answer(db, conversation, exc.message, None)


def apply_placement(db: Session, message_id: str, choice: str | None, choices: list[str] | None = None) -> dict:
    message = db.get(ConversationMessage, message_id)
    if message is None or message.role != "assistant":
        raise ApiError(404, "not_found", "没有这个选择")
    raw = message.sources if isinstance(message.sources, dict) else {}
    pending = raw.get("place_choice")
    if not isinstance(pending, dict) or pending.get("resolved") is True:
        raise ApiError(409, "conflict", "这个选择已经处理过")
    conversation = db.get(Conversation, message.conversation_id)
    if conversation is None:
        raise ApiError(404, "not_found", "没有这个对话")
    awaiting = str(pending.get("awaiting") or "")
    if awaiting == "target":
        picked = [item for item in (choices or []) if item in {"calendar", "todo"}]
        if choice in {"calendar", "todo"} and choice not in picked:
            picked.append(choice)
        if not picked:
            raise ApiError(422, "validation_error", "请选择日历、待办，或两个都选")
        return _finish_targets(db, conversation, message, pending, list(dict.fromkeys(picked)))
    expected = {item["id"] for item in choices_for(awaiting)}
    if choice not in expected:
        raise ApiError(422, "validation_error", "这个选项现在不能选")
    return _apply(db, conversation, message, pending, choice or "")


def _apply(db: Session, conversation: Conversation, message: ConversationMessage, pending: dict, choice: str) -> dict:
    if choice in {"morning", "afternoon"}:
        _fill_period(pending, choice == "afternoon")
        targets = pending.get("targets")
        if isinstance(targets, list) and targets:
            return _finish_targets(db, conversation, message, pending, [str(item) for item in targets])
        pending["awaiting"] = "target"
        pending["summary"] = _note_summary(pending) + "可以写入日历、待办，或两个都写。"
        return _settle(db, conversation, message, pending, pending["summary"], resolved=False)
    if choice == "skip":
        written = str(pending.get("written") or "")
        return _settle(db, conversation, message, pending, f"{written}没有写入系统日历。")
    if choice == "sync":
        errors = [problem for event_id in pending.get("event_ids") or [] if (problem := push_one(db, str(event_id)))]
        written = str(pending.get("written") or "")
        if errors:
            pending["summary"] = f"{written}系统日历没有写上：{errors[0]}要再同步，还是先不同步？"
            return _settle(db, conversation, message, pending, pending["summary"], resolved=False)
        return _settle(db, conversation, message, pending, f"{written}已同步到系统日历。")
    return _finish_targets(db, conversation, message, pending, [choice])


def _finish_targets(
    db: Session,
    conversation: Conversation,
    message: ConversationMessage | None,
    draft: dict,
    targets: list[str],
) -> dict:
    text, event_ids = _write_targets(db, draft, targets)
    draft["targets"] = targets
    draft["written"] = text
    if "calendar" in targets and event_ids:
        draft["event_ids"] = event_ids
        draft["awaiting"] = "sync"
        draft["summary"] = f"{text}要同步到系统日历吗？"
        if message is None:
            return _answer(db, conversation, draft["summary"], draft)
        return _settle(db, conversation, message, draft, draft["summary"], resolved=False)
    if message is None:
        return _answer(db, conversation, text, None)
    return _settle(db, conversation, message, draft, text)


def _offer_or_write(db: Session, conversation: Conversation, draft: dict) -> dict:
    if draft.get("hour") is not None and draft.get("start_time") is None:
        draft["awaiting"] = "period"
        clock = f"{draft['hour']}点"
        if draft.get("end_hour") is not None:
            clock = f"{clock}到{draft['end_hour']}点"
            if draft.get("end_minute"):
                clock = f"{clock}{draft['end_minute']}"
        draft["summary"] = f"「{draft['title']}」是 {_date_text(draft)} {clock}。这是上午还是下午？"
        return _answer(db, conversation, draft["summary"], draft)
    targets = draft.get("targets")
    if isinstance(targets, list) and targets:
        return _finish_targets(db, conversation, None, draft, [str(item) for item in targets])
    draft["awaiting"] = "target"
    draft["summary"] = _note_summary(draft) + "可以写入日历、待办，或两个都写。"
    return _answer(db, conversation, draft["summary"], draft)


def _note(text: str, today: date) -> dict | None:
    compact = " ".join(unicodedata.normalize("NFKC", text).split())
    if any(mark in compact for mark in _QUESTION):
        return None
    found = _DATE.search(compact)
    if found is None:
        return None
    clock = _clock(compact)
    if clock is None and not any(word in compact for word in ("开会", "考试", "上课", "日历", "待办", "日程", "任务")):
        return None
    title = _title(compact, found, clock["match"] if clock else None)
    if len(title) < 2:
        return None
    return {
        "kind": "note",
        "title": title[:200],
        "date": _resolve_day(found, today).isoformat(),
        "start_time": clock["start"] if clock else None,
        "end_time": clock["end"] if clock else None,
        "hour": clock["hour"] if clock else None,
        "minute": clock["minute"] if clock else 0,
        "end_hour": clock["end_hour"] if clock else None,
        "end_minute": clock["end_minute"] if clock else None,
        "event_type": "exam" if "考试" in compact else "course" if "课" in compact else "personal",
        "targets": _targets(compact),
        "import_id": None,
        "awaiting": None,
        "summary": "",
    }


def _clock(text: str) -> dict | None:
    ranged = _PERIOD_RANGE.search(text)
    if ranged is not None:
        return _resolved_range(ranged, ranged.group("period"))
    exact_range = _CLOCK_RANGE.search(text)
    if exact_range is not None:
        return _resolved_range(exact_range, None)
    bare_range = _BARE_RANGE.search(text)
    if bare_range is not None:
        return _open_or_closed(bare_range)
    period = _PERIOD.search(text)
    if period is not None:
        hour = _with_period(int(period.group("h")), period.group("period"))
        minute = int(period.group("m") or 0)
        shown = _hhmm(hour, minute)
        return _clock_dict(shown, None, None, minute, None, None, period) if shown else None
    exact = _CLOCK.search(text)
    if exact is not None:
        shown = _hhmm(int(exact.group("h")), int(exact.group("m")))
        return _clock_dict(shown, None, None, int(exact.group("m")), None, None, exact) if shown else None
    bare = _BARE.search(text)
    if bare is None:
        return None
    hour = int(bare.group("h"))
    minute = int(bare.group("m") or 0)
    if hour > 23 or minute > 59:
        return None
    if hour >= 13:
        return _clock_dict(_hhmm(hour, minute), None, None, minute, None, None, bare)
    return _clock_dict(None, None, hour, minute, None, None, bare)


def _resolved_range(found: re.Match[str], period: str | None) -> dict | None:
    start_hour = _with_period(int(found.group("h")), period)
    end_hour = _with_period(int(found.group("h2")), period)
    start_minute = int(found.group("m") or 0)
    end_minute = int(found.group("m2") or 0)
    start = _hhmm(start_hour, start_minute)
    end = _hhmm(end_hour, end_minute)
    if start is None or end is None or end <= start:
        return _clock_dict(start, None, start_minute, start_minute, None, None, found)
    return _clock_dict(start, end, None, start_minute, None, None, found)


def _open_or_closed(found: re.Match[str]) -> dict | None:
    hour = int(found.group("h"))
    minute = int(found.group("m") or 0)
    end_hour = int(found.group("h2"))
    end_minute = int(found.group("m2") or 0)
    if hour >= 13:
        start = _hhmm(hour, minute)
        end = _hhmm(end_hour, end_minute)
        if start and end and end > start:
            return _clock_dict(start, end, None, minute, None, None, found)
        return _clock_dict(start, None, None, minute, None, None, found) if start else None
    if hour > 23 or minute > 59 or end_hour > 23 or end_minute > 59:
        return None
    return _clock_dict(None, None, hour, minute, end_hour, end_minute, found)


def _clock_dict(
    start: str | None,
    end: str | None,
    hour: int | None,
    minute: int,
    end_hour: int | None,
    end_minute: int | None,
    match: re.Match[str],
) -> dict:
    return {
        "start": start,
        "end": end,
        "hour": hour,
        "minute": minute,
        "end_hour": end_hour,
        "end_minute": end_minute,
        "match": match,
    }


def _with_period(hour: int, period: str | None) -> int:
    if period in {"下午", "晚上"} and hour < 12:
        hour += 12
    if period == "中午" and hour < 11:
        hour += 12
    return hour


def _fill_period(pending: dict, afternoon: bool) -> None:
    hour = int(pending.get("hour") or 0)
    minute = int(pending.get("minute") or 0)
    if afternoon and hour < 12:
        hour += 12
    pending["start_time"] = f"{hour:02d}:{minute:02d}"
    end_hour = pending.get("end_hour")
    if end_hour is not None:
        end_hour = int(end_hour)
        end_minute = int(pending.get("end_minute") or 0)
        if afternoon and end_hour < 12:
            end_hour += 12
        end = f"{end_hour:02d}:{end_minute:02d}"
        if end > str(pending["start_time"]):
            pending["end_time"] = end
    pending["hour"] = None
    pending["end_hour"] = None


def _hhmm(hour: int, minute: int) -> str | None:
    if hour > 23 or minute > 59:
        return None
    return f"{hour:02d}:{minute:02d}"


def _resolve_day(found: re.Match[str], today: date) -> date:
    if found.group("rel") == "今天":
        return today
    if found.group("rel") == "明天":
        return today + timedelta(days=1)
    if found.group("rel") == "后天":
        return today + timedelta(days=2)
    monday = today - timedelta(days=today.weekday())
    if found.group("next"):
        return monday + timedelta(days=7 + _WEEKDAY[found.group("next_day")])
    if found.group("this"):
        return monday + timedelta(days=_WEEKDAY[found.group("this_day")])
    day = monday + timedelta(days=_WEEKDAY[found.group("plain_day")])
    if day < today:
        day += timedelta(days=7)
    return day


def _title(text: str, found: re.Match[str], clock: re.Match[str] | None) -> str:
    working = text
    for match in (clock, found):
        if match is not None:
            working = f"{working[: match.start()]} {working[match.end() :]}"
    for word in _FILLER:
        working = working.replace(word, " ")
    return " ".join(re.sub(r"[\s，,。.!！?？、：:]+", " ", working).split())


def _targets(text: str) -> list[str] | None:
    calendar = any(word in text for word in ("日历", "日程"))
    todo = any(word in text for word in ("待办", "任务"))
    picked = [name for name, present in (("calendar", calendar), ("todo", todo)) if present]
    return picked or None


def _short_choice(text: str, awaiting: str) -> str | None:
    compact = "".join(text.split())
    if len(compact) > 12:
        return None
    allowed = {item["id"]: item["label"] for item in choices_for(awaiting)}
    for choice, label in allowed.items():
        if compact == label or compact == label.removeprefix("写入"):
            return choice
    if awaiting == "period" and compact in {"早上", "上午"}:
        return "morning"
    if awaiting == "period" and compact in {"下午", "晚上"}:
        return "afternoon"
    if awaiting == "sync" and compact in {"同步", "要"}:
        return "sync"
    if awaiting == "sync" and compact in {"不同步", "不要"}:
        return "skip"
    return None


def _pending(db: Session, conversation_id: str) -> tuple[ConversationMessage, dict] | None:
    rows = db.scalars(
        select(ConversationMessage)
        .where(ConversationMessage.conversation_id == conversation_id)
        .order_by(ConversationMessage.created_at.desc())
    ).all()
    for message in rows:
        if message.role != "assistant" or not isinstance(message.sources, dict):
            continue
        choice = message.sources.get("place_choice")
        if isinstance(choice, dict) and choice.get("resolved") is not True and choice.get("awaiting"):
            return message, choice
    return None


def _write_targets(db: Session, draft: dict, targets: list[str]) -> tuple[str, list[str]]:
    if draft.get("kind") == "file":
        written, skipped, event_ids = _write_file(db, str(draft.get("import_id") or ""), targets)
        return _written_text(targets, written, skipped), event_ids
    return _write_note(db, draft, targets)


def _write_note(db: Session, draft: dict, targets: list[str]) -> tuple[str, list[str]]:
    title = str(draft.get("title") or "这件事")
    day = date.fromisoformat(str(draft["date"]))
    start_time = draft.get("start_time")
    end_time = draft.get("end_time")
    moment = _local_moment(day, str(start_time) if start_time else None)
    end = _local_moment(day, str(end_time)) if end_time else None
    if end is not None and end <= moment:
        end = None
    parts: list[str] = []
    event_ids: list[str] = []
    when = _when(draft)
    if "todo" in targets:
        create_todo(db, TodoIn(title=title, detail="由秘书写入", due_at=moment))
        parts.append(f"已写入待办：{title}，{when}。")
    if "calendar" in targets:
        created = create_event(
            db,
            EventIn(
                title=title,
                event_type=draft.get("event_type") if draft.get("event_type") in {"exam", "course", "personal"} else "personal",
                start_at=moment,
                end_at=end,
                all_day=start_time is None,
                origin="user",
                status="confirmed",
                source_label="秘书",
            ),
            sync_system=False,
        )
        event_ids.append(created.event.id)
        parts.append(f"已写入日历：{title}，{when}。")
    return "".join(parts), event_ids


def _write_file(db: Session, import_id: str, targets: list[str]) -> tuple[list[str], list[str], list[str]]:
    record = db.get(ImportRecord, import_id)
    if record is None or record.status != "pending":
        raise ApiError(409, "conflict", "这份文件已经处理过")
    chosen = [row for row in list_candidates(db, record.document_id) if row.selected and not row.duplicate_of]
    wants_calendar = "calendar" in targets
    skipped = [row.title for row in chosen if wants_calendar and not row.event_date]
    writing = [row for row in chosen if not (wants_calendar and not row.event_date)]
    if not writing:
        raise ApiError(422, "validation_error", "这些内容还没有日期，没有写入日历")
    if wants_calendar and "todo" in targets:
        import_target = "both"
    elif wants_calendar:
        import_target = "calendar"
    else:
        import_target = "todo"
    for row in writing:
        row.import_target = import_target
    confirm_import(db, import_id, sync_system=False)
    event_ids = [row.calendar_event_id for row in writing if wants_calendar and row.calendar_event_id]
    return [_row_label(row) for row in writing], skipped, event_ids


def _written_text(targets: list[str], written: list[str], skipped: list[str]) -> str:
    where = "日历和待办" if "calendar" in targets and "todo" in targets else "待办" if "todo" in targets else "日历"
    text = f"已写入{where}：" + "、".join(written) + "。"
    if skipped:
        text += "没有日期的没有写入：" + "、".join(skipped) + "。"
    return text


def _row_label(row) -> str:
    parts = [row.title]
    if row.event_date:
        parts.append(str(row.event_date))
    if row.start_time:
        clock = row.start_time
        if row.end_time:
            clock = f"{clock}–{row.end_time}"
        parts.append(clock)
    return " ".join(parts)


def _local_moment(day: date, clock: str | None) -> datetime:
    hour, minute = (0, 0) if not clock else (int(part) for part in clock.split(":"))
    local = datetime.combine(day, time(hour, minute)).astimezone()
    return local.astimezone(timezone.utc)


def _date_text(draft: dict) -> str:
    return str(draft.get("date") or "")


def _when(draft: dict) -> str:
    when = _date_text(draft)
    if draft.get("start_time"):
        when = f"{when} {draft['start_time']}"
        if draft.get("end_time"):
            when = f"{when}–{draft['end_time']}"
    return when


def _note_summary(draft: dict) -> str:
    return f"「{draft.get('title') or '这件事'}」是 {_when(draft)}。"


def _add_user(db: Session, conversation: Conversation, text: str) -> None:
    now = utcnow()
    if conversation.title == "新的对话":
        conversation.title = text[:40]
    conversation.updated_at = now
    db.add(
        ConversationMessage(
            id=_new_id(),
            conversation_id=conversation.id,
            role="user",
            content=text,
            sources={"items": []},
            created_at=now,
        )
    )


def _answer(db: Session, conversation: Conversation, text: str, choice: dict | None) -> dict:
    message = ConversationMessage(
        id=_new_id(),
        conversation_id=conversation.id,
        role="assistant",
        content=text,
        sources={"items": [], "place_choice": choice} if choice else {"items": []},
        created_at=utcnow(),
    )
    db.add(message)
    conversation.updated_at = message.created_at
    db.commit()
    db.refresh(message)
    return _result(conversation.id, message, text)


def _settle(db: Session, conversation: Conversation, message: ConversationMessage, pending: dict, text: str, *, resolved: bool = True) -> dict:
    pending = {**pending, "resolved": resolved, "summary": text}
    raw = message.sources if isinstance(message.sources, dict) else {}
    message.sources = {**raw, "place_choice": pending}
    message.content = text
    conversation.updated_at = utcnow()
    db.commit()
    db.refresh(message)
    return _result(conversation.id, message, text)


def _result(conversation_id: str, message: ConversationMessage, text: str) -> dict:
    return {
        "conversation_id": conversation_id,
        "message_id": message.id,
        "answer": text,
        "sources": [],
        "confirmations": [],
        "rejected_tools": [],
        "available": True,
        "placement": placement_view(message),
    }


def _new_id() -> str:
    from uuid import uuid4

    return str(uuid4())
