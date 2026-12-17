from __future__ import annotations

import hashlib
import re
from datetime import date, datetime, timezone
from pathlib import Path
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.calendar_service import DEFAULT_COLORS, create_event, delete_event, update_event
from app.config import Settings
from app.ai.secrets import model_key
from app.errors import ApiError
from app.files.extract import ExtractError, extract_document
from app.ai.provider import ProviderError
from app.files.multimodal import recognize_multimodal, summarize_transcript
from app.files.parse_schedule import CandidateDraft, explicit_date
from app.models import CalendarEvent, ExtractedEvent, ImportRecord, TodoItem, UploadedDocument, UserProfile, utcnow
from app.recurrence import RULES, as_utc
from app.schemas import DocumentOut, EventIn, ExtractedEventOut, ExtractedEventPatch, TodoIn
from app.services import read_settings
from app.todo_service import create_todo, delete_todo, update_todo

ALLOWED = {
    ".pdf": "application/pdf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}
MAGIC = {
    ".pdf": b"%PDF",
    ".png": b"\x89PNG",
    ".jpg": b"\xff\xd8\xff",
    ".jpeg": b"\xff\xd8\xff",
    ".xlsx": b"PK",
}


def list_documents(db: Session) -> list[UploadedDocument]:
    return list(db.scalars(select(UploadedDocument).order_by(UploadedDocument.created_at.desc())).all())


def get_document(db: Session, document_id: str) -> UploadedDocument:
    document = db.get(UploadedDocument, document_id)
    if document is None:
        raise ApiError(404, "not_found", "没有这份文件")
    return document


def get_import_for_document(db: Session, document_id: str) -> ImportRecord | None:
    return db.scalar(select(ImportRecord).where(ImportRecord.document_id == document_id))


def list_candidates(db: Session, document_id: str) -> list[ExtractedEvent]:
    return list(
        db.scalars(select(ExtractedEvent).where(ExtractedEvent.document_id == document_id).order_by(ExtractedEvent.title)).all()
    )


def read_bytes(settings: Settings, document: UploadedDocument) -> bytes:
    path = _safe_path(settings, document.stored_path)
    if not path.exists():
        raise ApiError(404, "not_found", "原始文件已经不在本地")
    return path.read_bytes()


def upload_document(db: Session, settings: Settings, filename: str, data: bytes, engine: str) -> UploadedDocument:
    if engine not in {"local", "multimodal"}:
        raise ApiError(422, "validation_error", "识别方式只能是本地或多模态")
    if len(data) == 0:
        raise ApiError(422, "validation_error", "文件是空的")
    if len(data) > settings.max_upload_bytes:
        raise ApiError(413, "payload_too_large", "文件超过 20 MB")
    suffix = Path(filename or "").suffix.lower()
    if suffix == ".xls":
        raise ApiError(422, "validation_error", "请把旧版 Excel 另存为 .xlsx 后再上传")
    if suffix not in ALLOWED or not data.startswith(MAGIC[suffix]):
        raise ApiError(422, "validation_error", "只接受 PDF、PNG、JPG 和 xlsx")
    original = Path(filename or "upload").name[:200]
    event_type = "exam" if "考试" in original else "course"
    settings_row = read_settings(db)
    if engine == "multimodal":
        if not settings_row.recognition.base_url or not settings_row.recognition.model:
            raise ApiError(422, "validation_error", "多模态识别用的是秘书的模型地址和名称，这两项还没保存")
        if not model_key():
            raise ApiError(422, "validation_error", "多模态识别需要密钥，密钥不会写入数据库")

    document_id = str(uuid4())
    relative = f"uploads/{document_id}{suffix}"
    path = _safe_path(settings, relative)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    digest = hashlib.sha256(data).hexdigest()
    duplicate = db.scalar(
        select(UploadedDocument).where(UploadedDocument.sha256 == digest, UploadedDocument.id != document_id)
    )
    document = UploadedDocument(
        id=document_id,
        profile_id=_profile_id(db),
        original_name=original,
        stored_path=relative,
        media_type=ALLOWED[suffix],
        byte_size=len(data),
        sha256=digest,
        status="extracted",
        error_message=None,
        warning="这份文件之前上传过，请核对是不是重复导入。" if duplicate is not None else None,
        extractor=None,
        created_at=utcnow(),
    )
    record = ImportRecord(
        id=str(uuid4()),
        document_id=document.id,
        profile_id=document.profile_id,
        status="pending",
        accepted_count=0,
        confirmed_at=None,
        created_at=utcnow(),
    )
    db.add(document)
    db.flush()
    db.add(record)
    db.flush()
    try:
        extractor, drafts, warning, transcript = extract_document(
            data, suffix, event_type, settings.data_dir / "cache", path.parent
        )
        source_text = transcript.strip() or _source_text(drafts) or _fallback_text(data, suffix)
        if engine == "multimodal":
            model_note = None
            try:
                model_drafts = recognize_multimodal(
                    source_text,
                    event_type,
                    settings_row.recognition.base_url or "",
                    settings_row.recognition.model or "",
                    model_key() or "",
                )
            except ProviderError as exc:
                model_drafts = []
                model_note = str(exc)
            except Exception:
                model_drafts = []
                model_note = "模型没有返回可解析的内容"
            summary = summarize_transcript(source_text, event_type) if source_text and not model_drafts else []
            if model_drafts:
                drafts = model_drafts
                extractor = "multimodal"
            elif summary and not any(draft.event_date for draft in drafts):
                drafts = summary
                extractor = "text"
                warning = "已按原文整理成一条待选。"
            elif warning:
                warning = f"{warning} 多模态没有返回可用结果，保留本地识别。"
            else:
                warning = "多模态没有返回可用结果，保留本地识别。"
            if model_note and not model_drafts and extractor != "text":
                warning = f"{warning} {model_note}" if warning else model_note
        document.extractor = extractor
        if not drafts:
            document.status = "failed"
            document.error_message = "没有识别出考试安排，可以直接修改或换一份更清晰的文件。"
        questions: list[dict[str, str | int]] = []
        for draft in drafts:
            duplicate_of = _duplicate_event(db, draft)
            row = _candidate(document.id, record.id, draft, duplicate_of)
            db.add(row)
            if draft.time_question and draft.ambiguous_clock is not None:
                start_hour, start_minute, end_hour, end_minute = draft.ambiguous_clock
                questions.append(
                    {
                        "candidate_id": row.id,
                        "question": draft.time_question,
                        "start_hour": start_hour,
                        "start_minute": start_minute,
                        "end_hour": end_hour,
                        "end_minute": end_minute,
                    }
                )
        if questions:
            from app.ai.assistant import ask_time_questions

            ask_time_questions(db, questions)
            asked = "时间没有写上午还是晚上，秘书已在对话里提问。"
            warning = f"{warning} {asked}" if warning else asked
        if warning:
            document.warning = warning if document.warning is None else f"{document.warning} {warning}"
    except ExtractError as exc:
        document.status = "failed"
        document.error_message = str(exc)
        document.extractor = None
    db.commit()
    db.refresh(document)
    return document


def update_candidate(db: Session, candidate_id: str, payload: ExtractedEventPatch) -> ExtractedEvent:
    row = db.get(ExtractedEvent, candidate_id)
    if row is None:
        raise ApiError(404, "not_found", "没有这条候选")
    record = db.get(ImportRecord, row.import_id)
    if record is None:
        raise ApiError(404, "not_found", "没有这次导入")
    review = set(row.needs_review if isinstance(row.needs_review, list) else [])
    if payload.title is not None:
        title = payload.title.strip()
        if len(title) < 1:
            raise ApiError(422, "validation_error", "标题不能为空")
        row.title = title[:200]
    if payload.event_type is not None:
        row.event_type = payload.event_type
    if payload.event_date is not None:
        if payload.event_date == "":
            row.event_date = None
            review.add("date")
        else:
            _parse_user_date(payload.event_date)
            row.event_date = payload.event_date
            review.discard("date")
    if payload.start_time is not None:
        row.start_time = _parse_user_time(payload.start_time, "开始时间")
        if row.start_time is None:
            review.add("start_time")
        else:
            review.discard("start_time")
    if payload.end_time is not None:
        row.end_time = _parse_user_time(payload.end_time, "结束时间")
        if row.end_time is None:
            review.add("end_time")
        else:
            review.discard("end_time")
    if payload.location is not None:
        row.location = payload.location.strip()[:200] or None
        if row.location is None:
            review.add("location")
        else:
            review.discard("location")
    if payload.import_target is not None:
        row.import_target = payload.import_target
    if "recurrence_rule" in payload.model_fields_set:
        row.recurrence_rule = payload.recurrence_rule if payload.recurrence_rule in RULES else None
    if payload.selected is not None:
        row.selected = payload.selected
    if row.start_time and row.end_time and row.end_time <= row.start_time:
        raise ApiError(422, "validation_error", "结束时间必须晚于开始时间")
    row.needs_review = sorted(review)
    row.status = "edited"
    db.commit()
    db.refresh(row)
    return row


def confirm_import(db: Session, import_id: str, *, replace: bool = False, sync_system: bool = True) -> ImportRecord:
    record = db.get(ImportRecord, import_id)
    if record is None:
        raise ApiError(404, "not_found", "没有这次导入")
    document = get_document(db, record.document_id)
    rows = list_candidates(db, document.id)
    missing_dates = [
        row.title
        for row in rows
        if row.selected
        and not row.duplicate_of
        and _includes_calendar(row.import_target)
        and not row.event_date
        and (replace or not row.calendar_event_id)
    ]
    if missing_dates:
        names = "、".join(missing_dates)
        raise ApiError(422, "validation_error", f"这些项目选择了日历，请先填写日期：{names}")
    accepted = 0
    for row in rows:
        if _write_candidate(db, document, row, replace=replace, sync_system=sync_system):
            accepted += 1
    record.status = "confirmed"
    record.accepted_count = accepted
    record.confirmed_at = utcnow()
    db.commit()
    db.refresh(record)
    return record


def discard_import(db: Session, import_id: str) -> ImportRecord:
    record = db.get(ImportRecord, import_id)
    if record is None:
        raise ApiError(404, "not_found", "没有这次导入")
    if record.status != "pending":
        raise ApiError(409, "conflict", "这次导入已经结束")
    for row in list_candidates(db, record.document_id):
        row.status = "rejected"
        row.selected = False
    record.status = "discarded"
    record.accepted_count = 0
    db.commit()
    db.refresh(record)
    return record


def to_document_out(db: Session, document: UploadedDocument) -> DocumentOut:
    record = get_import_for_document(db, document.id)
    return DocumentOut(
        id=document.id,
        original_name=document.original_name,
        media_type=document.media_type,
        byte_size=document.byte_size,
        status=document.status,  # type: ignore[arg-type]
        error_message=document.error_message,
        warning=document.warning,
        extractor=document.extractor,
        created_at=document.created_at,
        import_id=record.id if record else None,
        import_status=record.status if record else None,  # type: ignore[arg-type]
        accepted_count=record.accepted_count if record else 0,
        candidates=[to_candidate_out(row) for row in list_candidates(db, document.id)],
    )


def to_candidate_out(row: ExtractedEvent) -> ExtractedEventOut:
    review = row.needs_review if isinstance(row.needs_review, list) else []
    return ExtractedEventOut(
        id=row.id,
        title=row.title,
        event_type=row.event_type,  # type: ignore[arg-type]
        event_date=row.event_date,
        start_time=row.start_time,
        end_time=row.end_time,
        location=row.location,
        exam_kind=row.exam_kind,
        date_text=row.date_text,
        needs_review=[str(item) for item in review],
        confidence=row.confidence,
        status=row.status,  # type: ignore[arg-type]
        selected=row.selected,
        import_target=row.import_target,  # type: ignore[arg-type]
        recurrence_rule=row.recurrence_rule if row.recurrence_rule in RULES else None,  # type: ignore[arg-type]
        excerpt=row.excerpt,
        duplicate_of=row.duplicate_of,
        calendar_event_id=row.calendar_event_id,
        todo_id=row.todo_id,
    )


def _candidate(document_id: str, import_id: str, draft: CandidateDraft, duplicate_of: str | None) -> ExtractedEvent:
    return ExtractedEvent(
        id=str(uuid4()),
        document_id=document_id,
        import_id=import_id,
        title=draft.title,
        event_type=draft.event_type,
        event_date=draft.event_date.isoformat() if draft.event_date else None,
        start_time=draft.start_time,
        end_time=draft.end_time,
        location=draft.location,
        exam_kind=draft.exam_kind,
        date_text=draft.date_text,
        needs_review=draft.needs_review,
        confidence=draft.confidence,
        status="pending",
        selected=duplicate_of is None,
        import_target=draft.import_target,
        excerpt=draft.excerpt,
        duplicate_of=duplicate_of,
    )


def _duplicate_event(db: Session, draft: CandidateDraft) -> str | None:
    if draft.event_date is None or draft.start_time is None:
        return None
    start = _combine(draft.event_date.isoformat(), draft.start_time)
    title = _normal_title(draft.title)
    rows = db.scalars(select(CalendarEvent).where(CalendarEvent.status.in_(("confirmed", "pending")))).all()
    for row in rows:
        if _normal_title(row.title) != title:
            continue
        if abs((as_utc(row.start_at) - start).total_seconds()) < 60:
            return row.id
    return None


def delete_document(db: Session, settings: Settings, document_id: str) -> None:
    document = get_document(db, document_id)
    path = _safe_path(settings, document.stored_path)
    if path.exists():
        path.unlink()
    db.delete(document)
    db.commit()


def _write_candidate(db: Session, document: UploadedDocument, row: ExtractedEvent, *, replace: bool, sync_system: bool = True) -> bool:
    wants_calendar = row.selected and _includes_calendar(row.import_target)
    wants_todo = row.selected and _includes_todo(row.import_target)
    placed = bool(row.calendar_event_id or row.todo_id)
    if placed and not replace:
        if wants_calendar and not row.calendar_event_id:
            _ensure_calendar(db, document, row, update_existing=False, sync_system=sync_system)
        if wants_todo and not row.todo_id:
            _ensure_todo(db, row, update_existing=False)
        row.status = "accepted" if row.selected else "rejected"
        return row.selected
    if wants_calendar:
        _ensure_calendar(db, document, row, update_existing=True, sync_system=sync_system)
    elif row.calendar_event_id:
        _drop_owned_event(db, row)
    if wants_todo:
        _ensure_todo(db, row, update_existing=True)
    elif row.todo_id:
        _drop_todo(db, row)
    row.status = "accepted" if row.selected else "rejected"
    return row.selected


LABEL_COLORS = ("#007aff", "#ff9500", "#af52de", "#34c759", "#5ac8fa", "#8e8e93")


def _course_name(value: str) -> str:
    return "".join(re.sub(r"\[[^\]]+\]", "", value).split())


def _same_course(left: str, right: str) -> bool:
    first = _course_name(left)
    second = _course_name(right)
    if len(first) < 2 or len(second) < 2:
        return False
    if first == second:
        return True
    short, long = (first, second) if len(first) <= len(second) else (second, first)
    return len(short) >= 4 and short in long


def _label_color(title: str) -> str:
    name = _course_name(title) or title
    return LABEL_COLORS[sum(ord(char) for char in name) % len(LABEL_COLORS)]


def _event_payload(document: UploadedDocument, row: ExtractedEvent) -> EventIn:
    start, end, all_day = _calendar_times(row)
    return EventIn(
        title=row.title,
        event_type=row.event_type,  # type: ignore[arg-type]
        start_at=start,
        end_at=end,
        all_day=all_day,
        location=row.location,
        origin="document",
        status="confirmed",
        source_label=document.original_name[:80],
        notes=row.excerpt,
        color=_label_color(row.title),
        recurrence_rule=row.recurrence_rule if row.recurrence_rule in RULES else None,  # type: ignore[arg-type]
    )


def _same_day_subjects(db: Session, row: ExtractedEvent) -> list[CalendarEvent]:
    if not row.event_date:
        return []
    day = _parse_user_date(row.event_date)
    matches: list[CalendarEvent] = []
    for event in db.scalars(select(CalendarEvent).where(CalendarEvent.status == "confirmed")).all():
        if not _same_course(event.title, row.title):
            continue
        start = as_utc(event.start_at).astimezone()
        if (start.year, start.month, start.day) == (day.year, day.month, day.day):
            matches.append(event)
    return matches


def _worth_keeping(event: CalendarEvent, incoming: str) -> bool:
    if event.origin == "user" or event.color != DEFAULT_COLORS["exam"]:
        return True
    return len(_course_name(event.title)) + 1 < len(_course_name(incoming))


def _fill_existing(db: Session, event: CalendarEvent, payload: EventIn, *, keep_label: bool, sync_system: bool = True) -> None:
    if keep_label and _worth_keeping(event, payload.title):
        changes: dict[str, object] = {"title": event.title, "color": event.color, "origin": event.origin}
        if event.recurrence_rule in RULES and payload.recurrence_rule is None:
            changes["recurrence_rule"] = event.recurrence_rule
        payload = payload.model_copy(update=changes)
    elif event.color != DEFAULT_COLORS.get(event.event_type):
        payload = payload.model_copy(update={"color": event.color})
    update_event(db, event.id, payload, sync_system=sync_system)


def _ensure_calendar(
    db: Session,
    document: UploadedDocument,
    row: ExtractedEvent,
    *,
    update_existing: bool,
    sync_system: bool = True,
) -> None:
    payload = _event_payload(document, row)
    owned = _owned_event(db, row)
    matches = _same_day_subjects(db, row)
    preferred = _preferred_label(matches, owned.id if owned is not None else None)
    if preferred is not None:
        _fill_existing(db, preferred, payload, keep_label=True, sync_system=sync_system)
        removed: set[str] = set()
        for extra in matches:
            if extra.id == preferred.id or extra.origin != "document" or extra.id in removed:
                continue
            delete_event(db, extra.id)
            removed.add(extra.id)
        if owned is not None and owned.id != preferred.id and owned.id not in removed:
            delete_event(db, owned.id)
        row.calendar_event_id = preferred.id
        return
    if update_existing and owned is not None:
        _fill_existing(db, owned, payload, keep_label=False, sync_system=sync_system)
        return
    if row.calendar_event_id and db.get(CalendarEvent, row.calendar_event_id) is not None:
        return
    if row.duplicate_of and db.get(CalendarEvent, row.duplicate_of) is not None:
        row.calendar_event_id = row.duplicate_of
        return
    created = create_event(db, payload, dedup_key=f"document:{row.id}", sync_system=sync_system)
    row.calendar_event_id = created.event.id


def _preferred_label(matches: list[CalendarEvent], owned_id: str | None) -> CalendarEvent | None:
    others = [event for event in matches if event.id != owned_id]
    if not others:
        return None
    return sorted(others, key=lambda event: (event.origin != "user", event.color == DEFAULT_COLORS["exam"], len(event.title)))[0]


def _ensure_todo(db: Session, row: ExtractedEvent, *, update_existing: bool) -> None:
    due = _combine(row.event_date, row.start_time) if row.event_date and row.start_time else None
    payload = TodoIn(
        title=row.title,
        detail=row.excerpt,
        category=row.exam_kind,
        due_at=due,
        priority="medium",
        recurrence_rule=row.recurrence_rule if row.recurrence_rule in RULES else None,  # type: ignore[arg-type]
    )
    if update_existing and row.todo_id and db.get(TodoItem, row.todo_id) is not None:
        update_todo(db, row.todo_id, payload)
        return
    if row.todo_id and db.get(TodoItem, row.todo_id) is not None:
        return
    created = create_todo(db, payload)
    row.todo_id = created.id


def _owned_event(db: Session, row: ExtractedEvent) -> CalendarEvent | None:
    if not row.calendar_event_id:
        return None
    event = db.get(CalendarEvent, row.calendar_event_id)
    if event is None or event.dedup_key != f"document:{row.id}":
        return None
    return event


def _drop_owned_event(db: Session, row: ExtractedEvent) -> None:
    event = _owned_event(db, row)
    if event is not None:
        delete_event(db, event.id)
    row.calendar_event_id = None


def _drop_todo(db: Session, row: ExtractedEvent) -> None:
    if row.todo_id and db.get(TodoItem, row.todo_id) is not None:
        delete_todo(db, row.todo_id)
    row.todo_id = None


def _includes_calendar(target: str) -> bool:
    return target in ("calendar", "both")


def _includes_todo(target: str) -> bool:
    return target in ("todo", "both")


def _calendar_times(row: ExtractedEvent) -> tuple[datetime, datetime | None, bool]:
    if not row.event_date:
        raise ApiError(422, "validation_error", f"「{row.title}」选择了日历，请先填写日期")
    if row.start_time:
        end = _combine(row.event_date, row.end_time) if row.end_time else None
        return _combine(row.event_date, row.start_time), end, False
    return _combine(row.event_date, "00:00"), None, True


def _combine(event_date: str, clock_text: str) -> datetime:
    parsed = _parse_user_date(event_date)
    hour, minute = (int(part) for part in clock_text.split(":"))
    local = datetime(parsed.year, parsed.month, parsed.day, hour, minute).astimezone()
    return local.astimezone(timezone.utc)


def _parse_user_date(value: str) -> date:
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", value) is None:
        raise ApiError(422, "validation_error", "日期需要是 YYYY-MM-DD")
    year, month, day = (int(part) for part in value.split("-"))
    try:
        return date(year, month, day)
    except ValueError as exc:
        raise ApiError(422, "validation_error", "这个日期不存在") from exc


def _parse_user_time(value: str, label: str) -> str | None:
    if value == "":
        return None
    if re.fullmatch(r"\d{2}:\d{2}", value) is None:
        raise ApiError(422, "validation_error", f"{label}需要是 HH:MM")
    hour, minute = (int(part) for part in value.split(":"))
    if hour > 23 or minute > 59:
        raise ApiError(422, "validation_error", f"{label}不存在")
    return value


def _normal_title(value: str) -> str:
    return "".join(value.split()).casefold()


def _profile_id(db: Session) -> str | None:
    return db.scalar(select(UserProfile.id).order_by(UserProfile.created_at))


def _safe_path(settings: Settings, relative: str) -> Path:
    root = (settings.data_dir / "uploads").resolve()
    path = (settings.data_dir / relative).resolve()
    if not path.is_relative_to(root):
        raise ApiError(400, "invalid_path", "文件路径无效")
    return path


def _source_text(drafts: list[CandidateDraft]) -> str:
    return "\n".join(draft.excerpt for draft in drafts if draft.excerpt)


def _fallback_text(data: bytes, suffix: str) -> str:
    if suffix != ".pdf":
        return ""
    import pymupdf

    try:
        document = pymupdf.open(stream=data, filetype="pdf")
    except Exception:
        return ""
    try:
        return "\n".join(page.get_text("text") for page in document)[:20000]
    finally:
        document.close()


def source_has_explicit_date(source: str, year: int, month: int, day: int) -> bool:
    found = explicit_date(source)
    return found == date(year, month, day)
