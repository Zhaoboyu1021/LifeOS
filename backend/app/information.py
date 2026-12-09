from __future__ import annotations

import hashlib
import re
from datetime import datetime, timedelta
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.feed import FeedError, RawItem, explicit_dates, parse_feed, parse_html_listing
from app.adapters.http_source import FetchError, arxiv_query_url, http_get, require_public_http
from app.calendar_service import create_event, to_event_out
from app.errors import ApiError
from app.models import (
    CalendarEvent,
    Competition,
    InformationItem,
    InformationSource,
    ResearchPaper,
    UserInterest,
    utcnow,
)
from app.recurrence import as_utc
from app.schemas import EventIn, EventOut, SourceIn, SourcePatch

CATEGORIES = (
    "competition",
    "research",
    "internship",
    "lecture",
    "summer_school",
    "exchange",
    "campus",
    "custom",
)
SOURCE_TYPES = ("official_api", "rss", "web", "arxiv")
CREDIBILITY = ("high", "medium", "low", "unknown")
UNCONFIRMED_FIELDS = (
    "organizer",
    "contest_category",
    "level",
    "majors",
    "eligibility",
    "registration_start",
    "registration_deadline",
    "event_start",
    "event_end",
    "location",
    "participation_mode",
)
CJK = re.compile(r"[\u4e00-\u9fff]")


def list_sources(db: Session) -> list[InformationSource]:
    return list(db.scalars(select(InformationSource).order_by(InformationSource.name, InformationSource.id)).all())


def create_source(db: Session, payload: SourceIn) -> InformationSource:
    _check_source(payload.source_type, payload.endpoint, payload.category, payload.credibility, payload.fetch_interval_minutes)
    row = InformationSource(
        id=str(uuid4()),
        name=payload.name.strip(),
        source_type=payload.source_type,
        endpoint=require_public_http(payload.endpoint),
        config=payload.config,
        credibility=payload.credibility,
        enabled=payload.enabled,
        fetch_interval_minutes=payload.fetch_interval_minutes,
        category=payload.category,
        last_fetched_at=None,
        last_status=None,
        last_error=None,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def update_source(db: Session, source_id: str, payload: SourcePatch) -> InformationSource:
    row = _source(db, source_id)
    data = payload.model_dump(exclude_unset=True)
    if "name" in data and data["name"] is not None:
        name = data["name"].strip()
        if not name:
            raise ApiError(422, "validation_error", "来源名称不能为空")
        row.name = name[:120]
    source_type = data.get("source_type", row.source_type)
    endpoint = data.get("endpoint", row.endpoint)
    category = data.get("category", row.category)
    credibility = data.get("credibility", row.credibility)
    interval = data.get("fetch_interval_minutes", row.fetch_interval_minutes)
    _check_source(source_type, endpoint, category, credibility, interval)
    row.source_type = source_type
    row.endpoint = require_public_http(endpoint)
    row.category = category
    row.credibility = credibility
    row.fetch_interval_minutes = interval
    if "config" in data and data["config"] is not None:
        row.config = data["config"]
    if "enabled" in data and data["enabled"] is not None:
        row.enabled = data["enabled"]
    db.commit()
    db.refresh(row)
    return row


def delete_source(db: Session, source_id: str) -> None:
    row = _source(db, source_id)
    db.delete(row)
    db.commit()


def refresh_source(db: Session, source_id: str, getter=None) -> tuple[InformationSource, int, int]:
    source = _source(db, source_id)
    fetch = getter or http_get
    try:
        payload = fetch(_request_url(source))
        items = _parse(source, payload)
    except (FetchError, FeedError) as exc:
        source.last_status = "error"
        source.last_error = str(exc)[:300]
        source.last_fetched_at = utcnow()
        db.commit()
        db.refresh(source)
        return source, 0, 0
    inserted, updated = _apply(db, source, items)
    source.last_status = "ok"
    source.last_error = None
    source.last_fetched_at = utcnow()
    db.commit()
    db.refresh(source)
    return source, inserted, updated


def refresh_due(db: Session, getter=http_get) -> str:
    now = utcnow()
    sources = db.scalars(select(InformationSource).where(InformationSource.enabled.is_(True))).all()
    messages: list[str] = []
    for source in sources:
        if source.last_fetched_at is not None:
            due_at = as_utc(source.last_fetched_at) + timedelta(minutes=source.fetch_interval_minutes)
            if due_at > now:
                continue
        try:
            refreshed, inserted, _updated = refresh_source(db, source.id, getter)
        except Exception:
            current = db.get(InformationSource, source.id)
            if current is not None:
                current.last_status = "error"
                current.last_error = "采集失败，已保留原来的条目"
                current.last_fetched_at = utcnow()
                db.commit()
            messages.append(f"{source.name}: 失败")
            continue
        if refreshed.last_status == "error":
            messages.append(f"{source.name}: {refreshed.last_error}")
        else:
            messages.append(f"{source.name}: 新增 {inserted}")
    return "；".join(messages)[:500] if messages else "没有到点的信息源"


def list_information(
    db: Session,
    *,
    category: str | None,
    query: str | None,
    include_hidden: bool,
) -> list[tuple[InformationItem, int, str]]:
    rows = list(db.scalars(select(InformationItem).where(InformationItem.source_id.is_not(None))).all())
    interests = _interests(db)
    ranked: list[tuple[int, datetime | None, str, str, InformationItem]] = []
    needle = query.strip().casefold() if query and query.strip() else None
    for row in rows:
        if category and row.category != category:
            continue
        if not include_hidden and row.feedback == "not_interested":
            continue
        if needle and needle not in f"{row.title} {row.summary or ''}".casefold():
            continue
        score, matched = _score(db, row, interests)
        reason = _reason(db, row, matched)
        published = as_utc(row.published_at) if row.published_at else None
        ranked.append((score, published, row.title, row.id, row, reason))
    ranked.sort(key=lambda item: (-item[0], item[1] is None, -(item[1].timestamp() if item[1] else 0), item[2], item[3]))
    return [(item[4], item[0], item[5]) for item in ranked]


def set_feedback(db: Session, item_id: str, action: str) -> InformationItem:
    row = db.get(InformationItem, item_id)
    if row is None:
        raise ApiError(404, "not_found", "没有这条资讯")
    if action == "read":
        row.read_at = utcnow()
    elif action == "unread":
        row.read_at = None
    elif action == "clear":
        row.feedback = None
    elif action in {"favorite", "interested", "registered", "not_interested"}:
        row.feedback = action
        if row.read_at is None:
            row.read_at = utcnow()
    else:
        raise ApiError(422, "validation_error", "不支持这个反馈")
    row.updated_at = utcnow()
    db.commit()
    db.refresh(row)
    return row


def list_competitions(db: Session) -> list[Competition]:
    rows = [row for row in db.scalars(select(Competition)).all() if not _hidden(db, row.information_item_id)]
    rows.sort(key=lambda row: row.name)
    return rows


def list_papers(db: Session) -> list[ResearchPaper]:
    rows = [row for row in db.scalars(select(ResearchPaper)).all() if not _hidden(db, row.information_item_id)]
    rows.sort(
        key=lambda row: (
            row.published_at is None,
            -(as_utc(row.published_at).timestamp() if row.published_at else 0),
            row.title,
        )
    )
    return rows


def _hidden(db: Session, item_id: str) -> bool:
    item = db.get(InformationItem, item_id)
    return item is not None and item.feedback == "not_interested"


def save_subscription(db: Session, search_query: str) -> InformationSource:
    query = search_query.strip()
    if len(query) < 2:
        raise ApiError(422, "validation_error", "请填写要订阅的关键词")
    existing = db.scalar(select(InformationSource).where(InformationSource.source_type == "arxiv"))
    config = {"search_query": query, "max_results": 10}
    if existing is None:
        return create_source(
            db,
            SourceIn(
                name="arXiv",
                source_type="arxiv",
                endpoint="https://export.arxiv.org/api/query",
                config=config,
                credibility="high",
                enabled=True,
                fetch_interval_minutes=360,
                category="research",
            ),
        )
    existing.config = config
    existing.enabled = True
    db.commit()
    db.refresh(existing)
    return existing


def add_calendar_candidate(db: Session, competition_id: str, field: str) -> EventOut:
    row = db.get(Competition, competition_id)
    if row is None:
        raise ApiError(404, "not_found", "没有这场竞赛")
    moment = row.registration_deadline if field == "registration_deadline" else row.event_start
    if moment is None:
        raise ApiError(422, "validation_error", "这个时间还没有确认，不能写入日历")
    label = "报名截止" if field == "registration_deadline" else "开始"
    dedup = f"information:{row.information_item_id}:{field}"
    existing = db.scalar(select(CalendarEvent).where(CalendarEvent.dedup_key == dedup))
    if existing is not None:
        return to_event_out(existing)
    item = db.get(InformationItem, row.information_item_id)
    created = create_event(
        db,
        EventIn(
            title=f"{row.name} {label}"[:200],
            event_type="competition",
            start_at=as_utc(moment),
            all_day=True,
            origin="information",
            status="pending",
            source_label=(row.source_name or "")[:80] or None,
            notes=row.official_url,
        ),
        dedup_key=dedup,
    )
    if item is not None:
        item.updated_at = utcnow()
        db.commit()
    return created.event


def to_source_out(row: InformationSource) -> dict:
    return {
        "id": row.id,
        "name": row.name,
        "source_type": row.source_type,
        "endpoint": row.endpoint,
        "config": row.config if isinstance(row.config, dict) else {},
        "credibility": row.credibility,
        "enabled": row.enabled,
        "fetch_interval_minutes": row.fetch_interval_minutes,
        "category": row.category,
        "last_fetched_at": row.last_fetched_at,
        "last_status": row.last_status,
        "last_error": row.last_error,
    }


def _check_source(source_type: str, endpoint: str, category: str, credibility: str, interval: int) -> None:
    if source_type not in SOURCE_TYPES:
        raise ApiError(422, "validation_error", "来源类型不受支持")
    if category not in CATEGORIES:
        raise ApiError(422, "validation_error", "资讯类别不受支持")
    if credibility not in CREDIBILITY:
        raise ApiError(422, "validation_error", "可信度不受支持")
    if interval < 15 or interval > 10080:
        raise ApiError(422, "validation_error", "更新间隔需要在 15 分钟到 7 天之间")
    try:
        require_public_http(endpoint)
    except FetchError as exc:
        raise ApiError(422, "validation_error", str(exc)) from exc


def _source(db: Session, source_id: str) -> InformationSource:
    row = db.get(InformationSource, source_id)
    if row is None:
        raise ApiError(404, "not_found", "没有这个信息源")
    return row


def _request_url(source: InformationSource) -> str:
    if source.source_type == "arxiv":
        return arxiv_query_url(source.endpoint, source.config if isinstance(source.config, dict) else {})
    return require_public_http(source.endpoint)


def _parse(source: InformationSource, payload: str) -> list[RawItem]:
    if source.source_type == "web":
        return parse_html_listing(payload, source.endpoint)
    try:
        return parse_feed(payload)
    except FeedError as exc:
        raise FetchError("来源没有返回可解析的公开数据，没有写入新条目") from exc


def _apply(db: Session, source: InformationSource, items: list[RawItem]) -> tuple[int, int]:
    inserted = 0
    updated = 0
    interests = _interests(db)
    now = utcnow()
    for raw in items:
        if not raw.external_id or not raw.title:
            continue
        row = db.scalar(
            select(InformationItem).where(
                InformationItem.source_id == source.id,
                InformationItem.external_id == raw.external_id[:300],
            )
        )
        creating = row is None
        if row is None:
            row = InformationItem(
                id=str(uuid4()),
                source_id=source.id,
                title=raw.title[:300],
                category=source.category,
                external_id=raw.external_id[:300],
                canonical_url=raw.canonical_url,
                content_hash=_hash(raw.title),
                summary=raw.summary,
                published_at=raw.published_at,
                fetched_at=now,
                updated_at=now,
                credibility=source.credibility,
                time_status="confirmed" if raw.published_at else "unconfirmed",
                read_at=None,
                feedback=None,
            )
            db.add(row)
            db.flush()
            inserted += 1
        else:
            row.title = raw.title[:300]
            row.summary = raw.summary
            row.canonical_url = raw.canonical_url
            row.content_hash = _hash(raw.title)
            row.published_at = raw.published_at
            row.time_status = "confirmed" if raw.published_at else "unconfirmed"
            row.credibility = source.credibility
            row.category = source.category
            row.fetched_at = now
            row.updated_at = now
            updated += 1
        _score_value, matched = _score(db, row, interests)
        duplicate = _cross_source_duplicate(db, row)
        row.recommendation_reason = _reason_text(source.name, matched, duplicate)
        if source.category == "competition":
            _upsert_competition(db, source, row, raw)
        elif source.category == "research" or raw.arxiv_id:
            _upsert_paper(db, row, raw)
        if not creating:
            continue
    return inserted, updated


def _upsert_competition(db: Session, source: InformationSource, item: InformationItem, raw: RawItem) -> None:
    text = f"{raw.title} {raw.summary or ''}"
    deadline, start = explicit_dates(text)
    deadline = raw.registration_deadline or deadline
    start = raw.event_start or start
    missing = [name for name in UNCONFIRMED_FIELDS if name not in {"registration_deadline", "event_start"}]
    if deadline is None:
        missing.append("registration_deadline")
    if start is None:
        missing.append("event_start")
    row = db.scalar(select(Competition).where(Competition.information_item_id == item.id))
    if row is None:
        row = Competition(
            id=str(uuid4()),
            information_item_id=item.id,
            name=item.title,
            organizer=None,
            contest_category=None,
            level=None,
            majors=None,
            eligibility=None,
            registration_start=None,
            registration_deadline=deadline,
            event_start=start,
            event_end=None,
            location=None,
            participation_mode=None,
            official_url=item.canonical_url,
            source_name=source.name,
            source_url=source.endpoint,
            summary=item.summary,
            field_status=sorted(missing),
            updated_at=utcnow(),
        )
        db.add(row)
        return
    row.name = item.title
    row.registration_deadline = deadline
    row.event_start = start
    row.official_url = item.canonical_url
    row.source_name = source.name
    row.source_url = source.endpoint
    row.summary = item.summary
    row.field_status = sorted(missing)
    row.updated_at = utcnow()


def _upsert_paper(db: Session, item: InformationItem, raw: RawItem) -> None:
    if raw.arxiv_id:
        taken = db.scalar(select(ResearchPaper).where(ResearchPaper.arxiv_id == raw.arxiv_id))
        if taken is not None and taken.information_item_id != item.id:
            item.recommendation_reason = f"与已收录的 arXiv {raw.arxiv_id} 重复"
            return
    chinese = raw.summary if raw.summary and len(CJK.findall(raw.summary)) >= 40 else None
    row = db.scalar(select(ResearchPaper).where(ResearchPaper.information_item_id == item.id))
    if row is None:
        db.add(
            ResearchPaper(
                id=str(uuid4()),
                information_item_id=item.id,
                title=item.title,
                authors=raw.authors,
                abstract=raw.summary,
                chinese_summary=chinese,
                published_at=raw.published_at,
                direction=raw.direction,
                url=item.canonical_url,
                recommendation_reason=item.recommendation_reason,
                arxiv_id=raw.arxiv_id,
                updated_at=utcnow(),
            )
        )
        return
    row.title = item.title
    row.authors = raw.authors
    row.abstract = raw.summary
    row.chinese_summary = chinese
    row.published_at = raw.published_at
    row.direction = raw.direction
    row.url = item.canonical_url
    row.recommendation_reason = item.recommendation_reason
    row.arxiv_id = raw.arxiv_id
    row.updated_at = utcnow()


def _hash(title: str) -> str:
    normalized = " ".join(title.casefold().split())
    return hashlib.sha256(normalized.encode()).hexdigest()


def _interests(db: Session) -> list[str]:
    rows = db.scalars(select(UserInterest).where(UserInterest.active.is_(True))).all()
    return [row.value.strip() for row in rows if row.value.strip()]


def _score(db: Session, row: InformationItem, interests: list[str]) -> tuple[int, list[str]]:
    text = f"{row.title} {row.summary or ''}".casefold()
    matched = [word for word in interests if word.casefold() in text]
    score = len(matched) * 3 + {"high": 2, "medium": 1}.get(row.credibility, 0)
    if row.feedback == "favorite":
        score += 5
    elif row.feedback in {"interested", "registered"}:
        score += 3
    now = utcnow()
    if row.published_at is not None and now - as_utc(row.published_at) <= timedelta(days=7):
        score += 1
    competition = db.scalar(select(Competition).where(Competition.information_item_id == row.id))
    if competition is not None and competition.registration_deadline is not None:
        due = as_utc(competition.registration_deadline)
        if now <= due <= now + timedelta(days=14):
            score += 2
    return score, matched


def _reason(db: Session, row: InformationItem, matched: list[str]) -> str:
    source = db.get(InformationSource, row.source_id) if row.source_id else None
    name = source.name if source else "未知来源"
    duplicate = _cross_source_duplicate(db, row)
    return _reason_text(name, matched, duplicate)


def _reason_text(source_name: str, matched: list[str], duplicate: bool) -> str:
    if matched:
        reason = f"与你填写的兴趣「{matched[0]}」相符"
    else:
        reason = f"来自已启用的来源「{source_name}」"
    if duplicate:
        reason = f"{reason}。与其他来源的同名条目重复"
    return reason


def _cross_source_duplicate(db: Session, row: InformationItem) -> bool:
    if not row.content_hash:
        return False
    other = db.scalar(
        select(InformationItem).where(
            InformationItem.content_hash == row.content_hash,
            InformationItem.id != row.id,
        )
    )
    return other is not None
