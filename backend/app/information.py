from __future__ import annotations

import hashlib
import re
from datetime import datetime, timedelta
from urllib.parse import parse_qs, urlparse
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.feed import (
    FeedError,
    RawItem,
    article_body,
    article_pdf_links,
    contest_details,
    explicit_dates,
    internship_listing_unreadable,
    discover_feed_url,
    job_title_from_detail,
    listing_titles_need_recovery,
    parse_feed,
    parse_html_listing,
    parse_internship_listing,
    parse_site_page,
)
from app.adapters.http_source import (
    FetchError,
    arxiv_query_url,
    http_get,
    http_get_bytes,
    internship_listing_url,
    require_public_http,
    web_search_url,
)
from app.calendar_service import create_event, to_event_out
from app.errors import ApiError
from app.files.extract import pdf_plain_text
from app.models import (
    CalendarEvent,
    Competition,
    InformationItem,
    InformationSource,
    ResearchPaper,
    utcnow,
)
from app.ranking import RankedInformation, active_interests, adjust_weights, load_weights, measure, rank_item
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
    "scholarship",
    "postgraduate",
    "conference",
    "career",
    "language",
    "club",
    "policy",
    "opensource",
    "custom",
)
CATEGORY_LABELS = {
    "competition": "学科竞赛",
    "research": "科研前沿",
    "internship": "实习招聘",
    "lecture": "学术讲座",
    "summer_school": "暑期学校",
    "exchange": "海外交流",
    "campus": "校园通知",
    "scholarship": "奖学金",
    "postgraduate": "升学考研",
    "conference": "学术会议",
    "career": "职业发展",
    "language": "语言考试",
    "club": "校园活动",
    "policy": "政策通知",
    "opensource": "开源项目",
    "custom": "自定义",
}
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


def add_site_source(db: Session, url: str, name: str | None) -> InformationSource:
    text = " ".join(url.split())
    if "://" not in text:
        text = "https://" + text
    try:
        endpoint = require_public_http(text)
    except FetchError as exc:
        raise ApiError(422, "validation_error", str(exc)) from exc
    existing = db.scalar(select(InformationSource).where(InformationSource.endpoint == endpoint))
    if existing is not None:
        raise ApiError(409, "conflict", "这个网站已经加过了")
    host = (urlparse(endpoint).hostname or "").removeprefix("www.")
    label = " ".join((name or "").split()) or host
    if not label:
        raise ApiError(422, "validation_error", "请填写网站链接")
    return create_source(
        db,
        SourceIn(
            name=label[:120],
            source_type="web",
            endpoint=endpoint,
            config={"kind": "site"},
            credibility="unknown",
            category="custom",
        ),
    )


def notice_category(title: str) -> str:
    rules = (
        ("奖学金", "scholarship"),
        ("竞赛", "competition"),
        ("实习", "internship"),
        ("讲座", "lecture"),
        ("暑期学校", "summer_school"),
        ("夏令营", "summer_school"),
        ("交流", "exchange"),
        ("交换", "exchange"),
        ("留学", "exchange"),
        ("考研", "postgraduate"),
        ("保研", "postgraduate"),
        ("升学", "postgraduate"),
        ("会议", "conference"),
        ("招聘", "career"),
        ("就业", "career"),
        ("雅思", "language"),
        ("托福", "language"),
        ("社团", "club"),
        ("政策", "policy"),
        ("规定", "policy"),
    )
    for word, category in rules:
        if word in title:
            return category
    return "campus"


def save_signed_page(
    db: Session,
    page_url: str,
    page_title: str,
    links: list[tuple[str, str, datetime | None]],
) -> tuple[InformationSource, int, int]:
    try:
        endpoint = require_public_http(page_url)
    except FetchError as exc:
        raise ApiError(422, "validation_error", str(exc)) from exc
    if len(endpoint) > 2000:
        raise ApiError(422, "validation_error", "这个页面地址太长")
    chosen: dict[str, RawItem] = {}
    for title, url, published_at in links:
        label = " ".join(title.split())
        if not label:
            continue
        try:
            link = require_public_http(url)
        except FetchError as exc:
            raise ApiError(422, "validation_error", str(exc)) from exc
        if len(link) > 2000:
            raise ApiError(422, "validation_error", "有一条链接太长")
        external_id = _signed_external_id(link)
        current = chosen.get(external_id)
        if current is not None and _signed_url_rank(current.canonical_url, endpoint) >= _signed_url_rank(link, endpoint):
            continue
        chosen[external_id] = RawItem(
            external_id=external_id,
            title=label[:300],
            summary=None,
            canonical_url=link,
            published_at=published_at,
        )
    raws = list(chosen.values())
    if not raws:
        raise ApiError(422, "validation_error", "没有可保存的链接")
    source = _signed_source(db, endpoint, page_title)
    _prepare_signed_items(db, source)
    previous_urls = {
        row.external_id: row.canonical_url
        for row in db.scalars(select(InformationItem).where(InformationItem.source_id == source.id)).all()
        if row.external_id
    }
    inserted, updated = _apply(db, source, raws)
    for raw in raws:
        row = db.scalar(
            select(InformationItem).where(
                InformationItem.source_id == source.id,
                InformationItem.external_id == raw.external_id[:300],
            )
        )
        if row is None:
            continue
        row.category = notice_category(raw.title)
        old_url = previous_urls.get(raw.external_id)
        if old_url and _signed_url_rank(old_url, endpoint) > _signed_url_rank(row.canonical_url, endpoint):
            row.canonical_url = old_url
    _prepare_signed_items(db, source)
    source.enabled = False
    source.last_status = "ok"
    source.last_error = None
    source.last_fetched_at = utcnow()
    db.commit()
    db.refresh(source)
    return source, inserted, updated


_NOTICE_ASK = ("学校", "校园", "通知", "资讯", "相关", "公示", "名单", "最近", "有什么")

_QUESTION_CATEGORIES = (
    ("奖学金", "scholarship"),
    ("竞赛", "competition"),
    ("比赛", "competition"),
    ("实习", "internship"),
    ("讲座", "lecture"),
    ("暑期学校", "summer_school"),
    ("夏令营", "summer_school"),
    ("交流", "exchange"),
    ("交换", "exchange"),
    ("留学", "exchange"),
    ("考研", "postgraduate"),
    ("保研", "postgraduate"),
    ("会议", "conference"),
    ("招聘", "career"),
    ("就业", "career"),
    ("科研", "research"),
    ("论文", "research"),
)


def match_information_for_question(db: Session, question: str) -> list[InformationItem]:
    words = [word for word, _category in _QUESTION_CATEGORIES if word in question]
    categories = {category for word, category in _QUESTION_CATEGORIES if word in question}
    broad = any(word in question for word in ("资讯", "通知", "学校", "校园"))
    if not any(word in question for word in _NOTICE_ASK):
        return []
    if not categories and not broad:
        return []
    if not categories and not any(word in question for word in ("有什么", "有哪些", "最近", "哪些")):
        return []
    picked = [row for row in _secretary_information(db) if not categories or row.category in categories or any(word in row.title for word in words)]
    picked.sort(key=_information_recency)
    if categories:
        return picked[:5]
    return _spread_information(picked, 5)


def _information_recency(row: InformationItem) -> tuple[bool, float, float]:
    return (
        row.published_at is None,
        -(as_utc(row.published_at).timestamp() if row.published_at else 0),
        -(as_utc(row.fetched_at).timestamp()),
    )


def _secretary_information(db: Session) -> list[InformationItem]:
    visible = {item.row.id for item in list_information(db, category=None, query=None, include_hidden=False)}
    sources = {row.id: row for row in db.scalars(select(InformationSource)).all()}
    rows: list[InformationItem] = []
    for row in db.scalars(select(InformationItem).where(InformationItem.source_id.is_not(None))).all():
        if row.feedback == "not_interested":
            continue
        source = sources.get(row.source_id)
        if row.id in visible or _subscribed_topic(source):
            rows.append(row)
    return rows


def _subscribed_topic(source: InformationSource | None) -> bool:
    if source is None:
        return False
    if source.category in {"research", "internship"} or source.source_type == "arxiv":
        return True
    config = source.config if isinstance(source.config, dict) else {}
    return _uses_internship_listing(config)


def _spread_information(rows: list[InformationItem], limit: int) -> list[InformationItem]:
    grouped: dict[str, list[InformationItem]] = {}
    for row in rows:
        grouped.setdefault(row.source_id or row.id, []).append(row)
    order = sorted(grouped, key=lambda source_id: _information_recency(grouped[source_id][0]))
    picked: list[InformationItem] = []
    while len(picked) < limit and any(grouped[source_id] for source_id in order):
        for source_id in order:
            if grouped[source_id] and len(picked) < limit:
                picked.append(grouped[source_id].pop(0))
    return picked


def display_summary(row: InformationItem, source: InformationSource | None) -> str | None:
    if _is_signed_in(source) and not usable_notice_excerpt(row.summary):
        return None
    return row.summary


def usable_notice_excerpt(text: str | None) -> str:
    cleaned = " ".join((text or "").split())
    if len(cleaned) < 20:
        return ""
    if "首页" in cleaned and ("办事大厅" in cleaned or "待办中心" in cleaned):
        return ""
    if "您可以拖动模块" in cleaned or ("全部信息" in cleaned and "收起" in cleaned):
        return ""
    if re.search(r"uploadfiles|/pim/|https?://", cleaned, re.I):
        return ""
    if len(cleaned) < 80 and re.search(r"\d{4}-\d{2}-\d{2}", cleaned) and not re.search(r"[。！？]", cleaned):
        return ""
    if len(re.findall(r"[\u4e00-\u9fff]", cleaned)) < 8:
        return ""
    return cleaned


def signed_excerpts_needed(db: Session, question: str) -> list[dict[str, str]]:
    needed: list[dict[str, str]] = []
    for row in match_information_for_question(db, question):
        source = db.get(InformationSource, row.source_id) if row.source_id else None
        if not _is_signed_in(source) or not row.canonical_url:
            continue
        if usable_notice_excerpt(row.summary):
            continue
        needed.append({"id": row.id, "url": row.canonical_url, "list_url": source.endpoint if source else ""})
        if len(needed) == 5:
            break
    return needed


def save_signed_excerpt(db: Session, item_id: str, summary: str) -> InformationItem:
    row = db.get(InformationItem, item_id)
    if row is None:
        raise ApiError(404, "not_found", "没有这条资讯")
    source = db.get(InformationSource, row.source_id) if row.source_id else None
    if not _is_signed_in(source):
        raise ApiError(422, "validation_error", "只有登录后读取的通知可以补摘要")
    if not usable_notice_excerpt(row.summary) and row.summary:
        row.summary = None
    text = usable_notice_excerpt(summary)
    if not text:
        raise ApiError(422, "validation_error", "这段正文太短")
    row.summary = text[:800]
    row.updated_at = utcnow()
    db.commit()
    db.refresh(row)
    return row


def note_signed_failure(db: Session, page_url: str, message: str) -> bool:
    try:
        endpoint = require_public_http(page_url)
    except FetchError as exc:
        raise ApiError(422, "validation_error", str(exc)) from exc
    rows = list(db.scalars(select(InformationSource).where(InformationSource.endpoint == endpoint)).all())
    source = next((row for row in rows if _is_signed_in(row)), None)
    if source is None:
        source = _signed_source(db, endpoint, "")
    source.last_status = "error"
    source.last_error = " ".join(message.split())[:300] or "这次没有读出新的链接，原来的条目还在"
    source.last_fetched_at = utcnow()
    db.commit()
    return True


def _link_id(url: str) -> str:
    if len(url) <= 300:
        return url
    return hashlib.sha256(url.encode()).hexdigest()


def _pim_id(value: str | None) -> str | None:
    if not value:
        return None
    text = value.strip()
    if text.startswith("pim:"):
        ident = text[4:].strip()
        return ident[:280] or None
    try:
        fragment = urlparse(text).fragment
    except ValueError:
        return None
    found = parse_qs(fragment).get("pim_id") or []
    ident = found[0].strip() if found else ""
    return ident[:280] or None


def _signed_external_id(url: str) -> str:
    ident = _pim_id(url)
    if ident:
        return f"pim:{ident}"
    return _link_id(url)


def _signed_url_rank(url: str | None, endpoint: str) -> int:
    if not url:
        return 0
    score = 0
    try:
        parsed = urlparse(url)
        source = urlparse(endpoint)
    except ValueError:
        return 0
    if parse_qs(parsed.fragment).get("act"):
        score += 2
    if parsed.hostname and parsed.hostname == source.hostname:
        score += 1
    return score


def _prepare_signed_items(db: Session, source: InformationSource) -> None:
    rows = list(db.scalars(select(InformationItem).where(InformationItem.source_id == source.id)).all())
    groups: dict[str, list[InformationItem]] = {}
    for row in rows:
        ident = _pim_id(row.canonical_url) or _pim_id(row.external_id)
        if not ident:
            continue
        groups.setdefault(ident, []).append(row)
    endpoint = source.endpoint or ""
    for ident, group in groups.items():
        group.sort(
            key=lambda row: (
                _signed_url_rank(row.canonical_url, endpoint),
                1 if row.feedback else 0,
                1 if row.read_at else 0,
                row.fetched_at.timestamp() if row.fetched_at else 0,
            ),
            reverse=True,
        )
        keep = group[0]
        for extra in group[1:]:
            if extra.feedback and not keep.feedback:
                keep.feedback = extra.feedback
            if extra.read_at and (keep.read_at is None or extra.read_at < keep.read_at):
                keep.read_at = extra.read_at
            if extra.published_at and keep.published_at is None:
                keep.published_at = extra.published_at
                keep.time_status = extra.time_status
            db.delete(extra)
        db.flush()
        keep.external_id = f"pim:{ident}"
    db.flush()


def _collapse_signed_sources(db: Session) -> None:
    sources = [row for row in db.scalars(select(InformationSource)).all() if _is_signed_in(row)]
    if not sources:
        return
    for source in sources:
        _prepare_signed_items(db, source)
    db.commit()


def _signed_source(db: Session, endpoint: str, page_title: str) -> InformationSource:
    rows = list(db.scalars(select(InformationSource).where(InformationSource.endpoint == endpoint)).all())
    title = " ".join(page_title.split())[:120]
    for row in rows:
        if _is_signed_in(row):
            if title:
                row.name = title
            row.enabled = False
            return row
    host = (urlparse(endpoint).hostname or "").removeprefix("www.")
    return create_source(
        db,
        SourceIn(
            name=title or host or "学校页面",
            source_type="web",
            endpoint=endpoint,
            config={"kind": "signed-in"},
            credibility="unknown",
            enabled=False,
            category="custom",
        ),
    )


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


def delete_information_item(db: Session, item_id: str) -> None:
    row = db.get(InformationItem, item_id)
    if row is None:
        raise ApiError(404, "not_found", "没有这条资讯")
    if row.source_id and row.external_id:
        source = db.get(InformationSource, row.source_id)
        if source is not None and isinstance(source.config, dict):
            config = dict(source.config)
            excluded = [item for item in config.get("excluded_external_ids") or [] if isinstance(item, str) and item]
            if row.external_id not in excluded:
                excluded.append(row.external_id)
            config["excluded_external_ids"] = excluded[-200:]
            source.config = config
    db.delete(row)
    db.commit()


def refresh_source(db: Session, source_id: str, getter=None) -> tuple[InformationSource, int, int]:
    source = _source(db, source_id)
    if _is_signed_in(source):
        source.last_status = "error"
        source.last_error = "这个来源由本机在后台读取，这次没有改动原来的条目"
        source.last_fetched_at = utcnow()
        db.commit()
        db.refresh(source)
        return source, 0, 0
    _retarget_saved_search(db, source)
    fetch = getter or http_get
    try:
        payload = fetch(_request_url(source))
        config = source.config if isinstance(source.config, dict) else {}
        if _is_site(source):
            items = _read_site(source.endpoint, payload, fetch)
            if not items:
                raise FeedError("这个页面里没有读出新的条目，已保留原来的条目")
            note = None
        else:
            items = _parse(source, payload)
            if _uses_internship_listing(config) and internship_listing_unreadable(payload, items):
                raise FeedError("这次没有从页面里读出岗位，已保留原来的条目")
            if _uses_internship_listing(config) and listing_titles_need_recovery(payload):
                items = _recover_internship_titles(items, fetch)
            items, note = _select_web_items(source, items)
        if source.category == "competition" and source.source_type == "web":
            items = _read_contest_pages(items, fetch)
    except (FetchError, FeedError) as exc:
        source.last_status = "error"
        source.last_error = str(exc)[:300]
        source.last_fetched_at = utcnow()
        db.commit()
        db.refresh(source)
        return source, 0, 0
    if _web_query(source) and not items and note:
        if _drop_replaced_results(db, source, []):
            note = "公开页面里没有新的岗位。你标记过的还留着。"
        _remember_filter_note(source, note)
        source.last_status = "ok"
        source.last_error = None
        source.last_fetched_at = utcnow()
        db.commit()
        db.refresh(source)
        return source, 0, 0
    if _web_query(source) and not items:
        source.last_status = "error"
        source.last_error = "这次没有搜到公开页面，已保留原来的条目"
        source.last_fetched_at = utcnow()
        db.commit()
        db.refresh(source)
        return source, 0, 0
    inserted, updated = _apply(db, source, items)
    _drop_replaced_results(db, source, items)
    _remember_filter_note(source, note)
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
        if _is_signed_in(source):
            continue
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


SEARCH_QUERIES = {
    "就业": ("all:career OR all:employment", "career"),
    "职业发展": ("all:career", "career"),
    "机器学习": ('all:"machine learning"', "research"),
    "深度学习": ('all:"deep learning"', "research"),
    "人工智能": ("cat:cs.AI", "research"),
    "自然语言处理": ('all:"natural language processing"', "research"),
    "计算机视觉": ('all:"computer vision"', "research"),
    "数学建模": ('all:"mathematical modeling"', "competition"),
    "考研": ("all:graduate", "postgraduate"),
    "升学考研": ("all:graduate", "postgraduate"),
    "奖学金": ("all:scholarship", "scholarship"),
    "学术会议": ("all:conference", "conference"),
    "开源项目": ("all:open source", "opensource"),
    "语言考试": ("all:IELTS OR all:TOEFL", "language"),
    "雅思": ("all:IELTS", "language"),
    "托福": ("all:TOEFL", "language"),
}


def list_information(
    db: Session,
    *,
    category: str | None,
    query: str | None,
    include_hidden: bool,
) -> list[RankedInformation]:
    _collapse_signed_sources(db)
    rows = list(db.scalars(select(InformationItem).where(InformationItem.source_id.is_not(None))).all())
    sources = {row.id: row for row in db.scalars(select(InformationSource)).all()}
    interests = _interests(db)
    weights = load_weights(db)
    ranked: list[tuple] = []
    needle = query.strip().casefold() if query and query.strip() else None
    for row in rows:
        if category and row.category != category:
            continue
        if not include_hidden and row.feedback == "not_interested":
            continue
        source = sources.get(row.source_id)
        if needle and needle not in _search_text(row, source):
            continue
        score, components, route = rank_item(db, row, interests, source, weights)
        if needle is None and not include_hidden and route == "filter":
            continue
        reason = _reason(db, row, components.matched)
        published = as_utc(row.published_at) if row.published_at else None
        keep = bool(components.matched) or _is_site(source) or _is_signed_in(source) or row.feedback == "favorite"
        ranked.append((score, published, row.title, row.id, row, reason, keep, route, components.deadline_status))
    ranked.sort(key=lambda item: (-item[0], item[1] is None, -(item[1].timestamp() if item[1] else 0), item[2], item[3]))
    if interests and needle is None:
        related = [item for item in ranked if item[6]]
        if related:
            ranked = related
    return [
        RankedInformation(item[4], item[0], item[5], item[7], item[8])
        for item in ranked
    ]


def set_feedback(db: Session, item_id: str, action: str) -> InformationItem:
    row = db.get(InformationItem, item_id)
    if row is None:
        raise ApiError(404, "not_found", "没有这条资讯")
    source = db.get(InformationSource, row.source_id) if row.source_id else None
    components = measure(db, row, _interests(db), source)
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
    if action in {"read", "favorite", "interested", "registered", "not_interested"}:
        adjust_weights(db, action, components)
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
    config = source.config if isinstance(source.config, dict) else {}
    if _uses_internship_listing(config):
        return internship_listing_url(str(config.get("major") or ""), str(config.get("role") or ""))
    if str(config.get("web_query") or "").strip():
        if config.get("kind") == "web":
            return web_search_url(str(config.get("web_query") or ""))
        term = str(config.get("term") or "")
        major = str(config.get("major") or "")
        role = str(config.get("role") or "")
        query = _job_query(term, major, role) if (term or major or role) else str(config.get("web_query") or "")
        return web_search_url(query)
    if source.source_type == "arxiv":
        return arxiv_query_url(source.endpoint, config)
    return require_public_http(source.endpoint)


def _is_site(source: InformationSource | None) -> bool:
    if source is None or not isinstance(source.config, dict):
        return False
    return source.config.get("kind") == "site"


def _is_signed_in(source: InformationSource | None) -> bool:
    if source is None or not isinstance(source.config, dict):
        return False
    return source.config.get("kind") == "signed-in"


def _read_site(page_url: str, payload: str, fetch) -> list[RawItem]:
    try:
        return parse_feed(payload)
    except FeedError:
        pass
    feed = discover_feed_url(payload, page_url)
    if feed:
        try:
            require_public_http(feed)
            return parse_feed(fetch(feed))
        except (FetchError, FeedError):
            pass
    return parse_site_page(payload, page_url)


def _recover_internship_titles(items: list[RawItem], fetch) -> list[RawItem]:
    recovered: list[RawItem] = []
    for item in items:
        title = item.title
        url = (item.canonical_url or "").strip()
        if url:
            try:
                detail = job_title_from_detail(fetch(url))
            except FetchError:
                detail = ""
            if detail:
                title = detail
        recovered.append(
            RawItem(
                external_id=item.external_id,
                title=title,
                summary=item.summary,
                canonical_url=item.canonical_url,
                published_at=item.published_at,
            )
        )
    return recovered


def _uses_internship_listing(config: dict) -> bool:
    if config.get("listing") == "shixiseng":
        return True
    return bool(str(config.get("web_query") or "").strip() and (config.get("major") or config.get("role")))


def _parse(source: InformationSource, payload: str) -> list[RawItem]:
    config = source.config if isinstance(source.config, dict) else {}
    if _uses_internship_listing(config):
        return parse_internship_listing(payload, source.endpoint or internship_listing_url(str(config.get("major") or ""), str(config.get("role") or "")))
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
    excluded = _excluded_ids(source)
    for raw in items:
        if not raw.external_id or not raw.title:
            continue
        if raw.external_id[:300] in excluded:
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
            if raw.summary:
                row.summary = raw.summary
            row.canonical_url = raw.canonical_url
            row.content_hash = _hash(raw.title)
            if raw.published_at is not None:
                row.published_at = raw.published_at
                row.time_status = "confirmed"
            elif row.published_at is None:
                row.time_status = "unconfirmed"
            row.credibility = source.credibility
            row.category = source.category
            row.fetched_at = now
            row.updated_at = now
            updated += 1
        _score_value, matched = _score(db, row, interests, source)
        duplicate = _cross_source_duplicate(db, row)
        row.recommendation_reason = _reason_text(source.name, matched, duplicate)
        if source.category == "competition":
            _upsert_competition(db, source, row, raw)
        elif source.category == "research" or raw.arxiv_id:
            _upsert_paper(db, row, raw)
        if not creating:
            continue
    return inserted, updated


def _contest_fields_filled(item: RawItem) -> bool:
    return all(
        (
            item.organizer,
            item.location,
            item.event_start,
            item.event_end,
            item.registration_deadline,
            item.summary,
        )
    )


def _apply_contest_details(item: RawItem, details: dict[str, object], overwrite: bool) -> None:
    item.detail_read = True

    def take_text(current: str | None, key: str) -> str | None:
        incoming = _text_detail(details.get(key))
        if overwrite:
            return incoming
        return current or incoming

    def take_time(current: datetime | None, key: str) -> datetime | None:
        incoming = _time_detail(details.get(key))
        if overwrite:
            return incoming
        return current or incoming

    item.organizer = take_text(item.organizer, "organizer")
    item.location = take_text(item.location, "location")
    item.event_end = take_time(item.event_end, "event_end")
    event_start = take_time(item.event_start, "event_start")
    deadline = take_time(item.registration_deadline, "registration_deadline")
    if event_start is not None:
        item.event_start = event_start
    if deadline is not None:
        item.registration_deadline = deadline
    summary = take_text(item.summary, "summary")
    if summary:
        item.summary = summary
    published = _time_detail(details.get("published_at"))
    if published is not None and item.published_at is None:
        item.published_at = published


def _read_contest_pages(items: list[RawItem], fetch) -> list[RawItem]:
    updated: list[RawItem] = []
    for index, item in enumerate(items):
        if index >= 12 or not item.canonical_url:
            updated.append(item)
            continue
        try:
            payload = fetch(item.canonical_url)
        except FetchError:
            updated.append(item)
            continue
        details = contest_details(article_body(payload, item.title))
        _apply_contest_details(item, details, overwrite=True)
        for pdf_url in article_pdf_links(payload, item.title, item.canonical_url):
            if _contest_fields_filled(item):
                break
            try:
                pdf_text = pdf_plain_text(http_get_bytes(pdf_url))
            except FetchError:
                continue
            if not pdf_text:
                continue
            _apply_contest_details(item, contest_details(pdf_text), overwrite=False)
        updated.append(item)
    return updated


def _text_detail(value: object) -> str | None:
    return value if isinstance(value, str) and value else None


def _time_detail(value: object) -> datetime | None:
    return value if isinstance(value, datetime) else None


def _contest_facts(raw: RawItem) -> dict[str, object]:
    deadline, start = explicit_dates(f"{raw.title} {raw.summary or ''}")
    return {
        "organizer": raw.organizer,
        "location": raw.location,
        "registration_deadline": raw.registration_deadline or deadline,
        "event_start": raw.event_start or start,
        "event_end": raw.event_end,
        "summary": raw.summary,
    }


def _field_status(values: dict[str, object]) -> list[str]:
    return sorted(name for name in UNCONFIRMED_FIELDS if not values.get(name))


def _upsert_competition(db: Session, source: InformationSource, item: InformationItem, raw: RawItem) -> None:
    facts = _contest_facts(raw)
    row = db.scalar(select(Competition).where(Competition.information_item_id == item.id))
    if row is None:
        row = Competition(
            id=str(uuid4()),
            information_item_id=item.id,
            name=item.title,
            organizer=_text_detail(facts["organizer"]),
            contest_category=None,
            level=None,
            majors=None,
            eligibility=None,
            registration_start=None,
            registration_deadline=_time_detail(facts["registration_deadline"]),
            event_start=_time_detail(facts["event_start"]),
            event_end=_time_detail(facts["event_end"]),
            location=_text_detail(facts["location"]),
            participation_mode=None,
            official_url=item.canonical_url,
            source_name=source.name,
            source_url=source.endpoint,
            summary=item.summary,
            field_status=_field_status(facts),
            updated_at=utcnow(),
        )
        db.add(row)
        return
    if raw.detail_read:
        row.organizer = _text_detail(facts["organizer"])
        row.location = _text_detail(facts["location"])
        row.registration_deadline = _time_detail(facts["registration_deadline"])
        row.event_start = _time_detail(facts["event_start"])
        row.event_end = _time_detail(facts["event_end"])
        row.summary = item.summary
    else:
        if row.registration_deadline is None:
            row.registration_deadline = _time_detail(facts["registration_deadline"])
        if row.event_start is None:
            row.event_start = _time_detail(facts["event_start"])
        if item.summary and not row.summary:
            row.summary = item.summary
    row.name = item.title
    row.official_url = item.canonical_url
    row.source_name = source.name
    row.source_url = source.endpoint
    current = {
        "organizer": row.organizer,
        "contest_category": row.contest_category,
        "level": row.level,
        "majors": row.majors,
        "eligibility": row.eligibility,
        "registration_start": row.registration_start,
        "registration_deadline": row.registration_deadline,
        "event_start": row.event_start,
        "event_end": row.event_end,
        "location": row.location,
        "participation_mode": row.participation_mode,
    }
    row.field_status = _field_status(current)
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
    return active_interests(db)


JOB_WORDS = ("实习", "招聘", "校招", "春招", "秋招", "内推")
JOB_SOURCE_NAME = "搜索：实习招聘"
WEB_SEARCH_ENDPOINT = "https://cn.bing.com/search"


def search_information(
    db: Session,
    query: str,
    *,
    major: str = "",
    role: str = "",
) -> tuple[str, str | None, str | None, int, list[RankedInformation]]:
    term = " ".join(query.split())
    major = " ".join(major.split())
    role = " ".join(role.split())
    if not term and not major and not role:
        raise ApiError(422, "validation_error", "请填写要搜索的词")
    if len(term) > 80 or len(major) > 80 or len(role) > 80:
        raise ApiError(422, "validation_error", "搜索词过长")
    if _is_internship_search(term, major, role):
        return _search_jobs(db, term, major, role)
    if not term:
        raise ApiError(422, "validation_error", "请填写要搜索的词")
    if _is_research_search(term):
        return _search_papers(db, term)
    return _search_web(db, term)


def _is_research_search(term: str) -> bool:
    return "科研" in term


def _search_term(source: InformationSource) -> str:
    config = source.config if isinstance(source.config, dict) else {}
    saved = str(config.get("term") or "").strip()
    if saved:
        return saved
    if source.name.startswith("搜索："):
        return source.name.removeprefix("搜索：").strip()
    return ""


def _retarget_saved_search(db: Session, source: InformationSource) -> None:
    if not source.name.startswith("搜索：") or source.name == JOB_SOURCE_NAME:
        return
    term = _search_term(source)
    if not term or _is_research_search(term) or "实习" in term:
        return
    config = source.config if isinstance(source.config, dict) else {}
    if config.get("kind") == "web" and source.source_type == "rss" and source.endpoint == WEB_SEARCH_ENDPOINT:
        return
    source.source_type = "rss"
    source.endpoint = WEB_SEARCH_ENDPOINT
    source.category = _web_category(term)
    source.config = _keep_exclusions(source, {"kind": "web", "web_query": term, "term": term})
    source.enabled = True
    db.commit()


def _web_category(term: str) -> str:
    _query, category = _search_target(term)
    if any(word in term for word in ("竞赛", "比赛")):
        return "competition"
    if category == "research":
        return "custom"
    return category


def _search_web(
    db: Session, term: str
) -> tuple[str, str | None, str | None, int, list[RankedInformation]]:
    name = f"搜索：{term}"[:120]
    category = _web_category(term)
    source = db.scalar(select(InformationSource).where(InformationSource.name == name))
    config = _keep_exclusions(source, {"kind": "web", "web_query": term, "term": term})
    if source is None:
        source = create_source(
            db,
            SourceIn(
                name=name,
                source_type="rss",
                endpoint=WEB_SEARCH_ENDPOINT,
                config=config,
                credibility="unknown",
                enabled=True,
                fetch_interval_minutes=360,
                category=category,  # type: ignore[arg-type]
            ),
        )
    else:
        source.source_type = "rss"
        source.endpoint = WEB_SEARCH_ENDPOINT
        source.category = category
        source.config = config
        source.enabled = True
        db.commit()
    refreshed, inserted, _updated = refresh_source(db, source.id)
    rows = list_information(db, category=None, query=term, include_hidden=False)
    return category, refreshed.last_error, None, inserted, rows


def _search_papers(
    db: Session, term: str
) -> tuple[str, str | None, str | None, int, list[RankedInformation]]:
    arxiv_query, category = _search_target(term)
    if category != "research":
        category = "research"
    name = f"搜索：{term}"[:120]
    source = db.scalar(select(InformationSource).where(InformationSource.name == name))
    config = _keep_exclusions(source, {"search_query": arxiv_query, "max_results": 10, "term": term})
    if source is None:
        source = create_source(
            db,
            SourceIn(
                name=name,
                source_type="arxiv",
                endpoint="https://export.arxiv.org/api/query",
                config=config,
                credibility="high",
                enabled=True,
                fetch_interval_minutes=360,
                category="research",
            ),
        )
    else:
        source.source_type = "arxiv"
        source.endpoint = "https://export.arxiv.org/api/query"
        source.config = config
        source.category = "research"
        source.enabled = True
        db.commit()
    refreshed, inserted, _updated = refresh_source(db, source.id)
    rows = list_information(db, category=None, query=term, include_hidden=False)
    return category, refreshed.last_error, None, inserted, rows


def _is_internship_search(term: str, major: str, role: str) -> bool:
    if "实习" in term:
        return True
    return not term and bool(major or role)


def _job_query(term: str, major: str, role: str) -> str:
    parts = ["实习招聘"]
    if role:
        parts.append(role)
    if major:
        parts.append(major)
    if term and term not in {"实习", "实习招聘", "实习生"}:
        parts.append(term)
    return " ".join(parts)


def _search_jobs(
    db: Session,
    term: str,
    major: str,
    role: str,
) -> tuple[str, str | None, str | None, int, list[RankedInformation]]:
    source = db.scalar(select(InformationSource).where(InformationSource.name == JOB_SOURCE_NAME))
    if major or role:
        endpoint = internship_listing_url(major, role)
        source_type = "web"
        config = _keep_exclusions(
            source,
            {
                "listing": "shixiseng",
                "web_query": " ".join(part for part in (role, major) if part),
                "major": major,
                "role": role,
                "term": term or "实习招聘",
            },
        )
    else:
        endpoint = WEB_SEARCH_ENDPOINT
        source_type = "rss"
        config = _keep_exclusions(
            source,
            {"web_query": _job_query(term, major, role), "major": major, "role": role, "term": term or "实习招聘"},
        )
    if source is None:
        source = create_source(
            db,
            SourceIn(
                name=JOB_SOURCE_NAME,
                source_type=source_type,  # type: ignore[arg-type]
                endpoint=endpoint,
                config=config,
                credibility="unknown",
                enabled=True,
                fetch_interval_minutes=360,
                category="internship",
            ),
        )
    else:
        source.source_type = source_type
        source.endpoint = endpoint
        source.config = config
        source.category = "internship"
        source.enabled = True
        db.commit()
    refreshed, inserted, _updated = refresh_source(db, source.id)
    current = db.get(InformationSource, source.id)
    note = None
    if current is not None and isinstance(current.config, dict):
        saved = current.config.get("filter_note")
        note = str(saved) if saved else None
    rows = list_information(db, category="internship", query="实习", include_hidden=False)
    return "internship", refreshed.last_error, note, inserted, rows


def _excluded_ids(source: InformationSource) -> set[str]:
    config = source.config if isinstance(source.config, dict) else {}
    raw = config.get("excluded_external_ids")
    if not isinstance(raw, list):
        return set()
    return {item[:300] for item in raw if isinstance(item, str) and item}


def _keep_exclusions(source: InformationSource | None, config: dict) -> dict:
    if source is None:
        return config
    excluded = _excluded_ids(source)
    if not excluded:
        return config
    return {**config, "excluded_external_ids": list(excluded)}


def _web_query(source: InformationSource) -> str:
    config = source.config if isinstance(source.config, dict) else {}
    return str(config.get("web_query") or "").strip()


def _page_text(item: RawItem) -> str:
    return f"{item.title} {item.summary or ''}".casefold()


def _is_job_page(item: RawItem) -> bool:
    text = _page_text(item)
    return any(word.casefold() in text for word in JOB_WORDS)


def _select_web_items(source: InformationSource, items: list[RawItem]) -> tuple[list[RawItem], str | None]:
    config = source.config if isinstance(source.config, dict) else {}
    if _uses_internship_listing(config):
        if not items:
            return [], "这个专业和岗位暂时没有公开的实习岗位。"
        words = [str(config.get("major") or "").strip(), str(config.get("role") or "").strip()]
        words = [word for word in words if word]
        if not words:
            return items, None
        matched = [item for item in items if any(word.casefold() in _page_text(item) for word in words)]
        if not matched:
            return [], "这些岗位没有写上这个专业或岗位。"
        if len(matched) < len(items):
            return matched, "标题里没有这个专业或岗位的，没有留下。"
        return matched, None
    if not _web_query(source):
        return items, None
    if config.get("kind") == "web":
        return items, None
    jobs = [item for item in items if _is_job_page(item)]
    if not jobs:
        if items:
            return [], "这次的公开页面里没有实习或招聘信息。"
        return [], None
    config = source.config if isinstance(source.config, dict) else {}
    words = [str(config.get("major") or "").strip(), str(config.get("role") or "").strip()]
    words = [word for word in words if word]
    if not words:
        return jobs, None
    strict = [item for item in jobs if all(word.casefold() in _page_text(item) for word in words)]
    if strict:
        return strict, None
    loose = [item for item in jobs if any(word.casefold() in _page_text(item) for word in words)]
    if loose:
        return loose, "没有同时写着这个专业和岗位的页面，先显示写了其中一项的实习或招聘信息。"
    return jobs, "这些页面没有写上这个专业或岗位，只留下了实习或招聘信息。"


MARKED_FEEDBACK = frozenset({"favorite", "interested", "registered", "not_interested"})


def _drop_replaced_results(db: Session, source: InformationSource, items: list[RawItem]) -> int:
    if not _web_query(source):
        return 0
    keep = {item.external_id[:300] for item in items if item.external_id and item.title}
    kept = 0
    rows = db.scalars(select(InformationItem).where(InformationItem.source_id == source.id)).all()
    for row in rows:
        if row.external_id in keep:
            continue
        if row.feedback in MARKED_FEEDBACK:
            kept += 1
            continue
        db.delete(row)
    return kept


def _remember_filter_note(source: InformationSource, note: str | None) -> None:
    if not _web_query(source) or not isinstance(source.config, dict):
        return
    config = dict(source.config)
    if note:
        config["filter_note"] = note
    else:
        config.pop("filter_note", None)
    source.config = config


def _search_target(term: str) -> tuple[str, str]:
    known = SEARCH_QUERIES.get(term)
    if known is not None:
        return known
    for key, label in CATEGORY_LABELS.items():
        if term == label and key != "custom":
            return (f"all:{term}", key)
    return (f"all:{term}", "research" if term.isascii() else "custom")


def _search_text(row: InformationItem, source: InformationSource | None) -> str:
    label = CATEGORY_LABELS.get(row.category, "")
    name = source.name if source else ""
    return f"{row.title} {row.summary or ''} {label} {name}".casefold()


def _score(
    db: Session,
    row: InformationItem,
    interests: list[str],
    source: InformationSource | None = None,
) -> tuple[int, list[str]]:
    score, components, _route = rank_item(db, row, interests, source)
    return score, components.matched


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
