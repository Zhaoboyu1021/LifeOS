from __future__ import annotations

from datetime import datetime, timedelta
from typing import Literal, NamedTuple
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    AppSetting,
    Competition,
    InformationItem,
    InformationSource,
    Notification,
    UserInterest,
    UserProfile,
    utcnow,
)
from app.recurrence import as_utc

WEIGHTS_KEY = "rank_weights"
WEIGHT_KEYS = ("alpha", "beta", "gamma", "delta")
DEFAULT_WEIGHTS = {"alpha": 0.35, "beta": 0.30, "gamma": 0.15, "delta": 0.20}
WEIGHT_MIN = 0.10
WEIGHT_MAX = 0.50
WEIGHT_STEP = 0.02
FILTER_BELOW = 0.30
BRIEFING_AT = 0.55
REMIND_WITHIN = timedelta(hours=72)
PROTECT_DEADLINE_WITHIN = timedelta(days=14)
HOMEPAGE_LIMIT = 5
BRIEFING_LIMIT = 3
KEEP_WORDS = ("奖学金", "考试", "报名", "截止", "会议", "选课", "成绩")
CATEGORY_LABELS = {
    "competition": "学科竞赛",
    "research": "科研前沿",
    "internship": "实习招聘",
    "lecture": "学术讲座",
    "summer_school": "暑期学校",
    "overseas": "海外交流",
    "campus": "校园通知",
    "scholarship": "奖学金",
    "further_study": "升学考研",
    "conference": "学术会议",
    "career": "职业发展",
    "language": "语言考试",
    "activity": "校园活动",
    "policy": "政策通知",
    "opensource": "开源项目",
    "custom": "自定义",
}

RouteName = Literal["remind", "briefing", "display", "filter"]
DeadlineStatus = Literal["confirmed", "unconfirmed"]


class RankWeights(NamedTuple):
    alpha: float
    beta: float
    gamma: float
    delta: float


class RankComponents(NamedTuple):
    relevance: float
    urgency: float
    quality: float
    preference: float
    matched: list[str]
    confirmed_due: datetime | None
    source_url: str | None
    deadline_status: DeadlineStatus | None
    protected: bool


class RankedInformation(NamedTuple):
    row: InformationItem
    score: int
    reason: str
    route: RouteName
    deadline_status: DeadlineStatus | None


def load_weights(db: Session) -> RankWeights:
    row = db.get(AppSetting, WEIGHTS_KEY)
    if row is None or not isinstance(row.value, dict):
        return RankWeights(**DEFAULT_WEIGHTS)
    raw = {key: row.value.get(key, DEFAULT_WEIGHTS[key]) for key in WEIGHT_KEYS}
    try:
        values = {key: float(raw[key]) for key in WEIGHT_KEYS}
    except (TypeError, ValueError):
        return RankWeights(**DEFAULT_WEIGHTS)
    return RankWeights(**_normalize(values))


def save_weights(db: Session, weights: RankWeights) -> RankWeights:
    normalized = RankWeights(**_normalize(weights._asdict()))
    now = utcnow()
    row = db.get(AppSetting, WEIGHTS_KEY)
    payload = normalized._asdict()
    if row is None:
        db.add(AppSetting(key=WEIGHTS_KEY, value=payload, updated_at=now))
    else:
        row.value = payload
        row.updated_at = now
    db.commit()
    return normalized


def reset_weights(db: Session) -> RankWeights:
    return save_weights(db, RankWeights(**DEFAULT_WEIGHTS))


def clear_weights(db: Session) -> None:
    row = db.get(AppSetting, WEIGHTS_KEY)
    if row is not None:
        db.delete(row)
        db.commit()


def measure(
    db: Session,
    row: InformationItem,
    interests: list[str],
    source: InformationSource | None,
) -> RankComponents:
    competition = db.scalar(select(Competition).where(Competition.information_item_id == row.id))
    body = f"{row.title} {row.summary or ''}".casefold()
    label = CATEGORY_LABELS.get(row.category, "")
    matched = [word for word in interests if word.casefold() in body]
    for word in interests:
        if label and word.casefold() == label.casefold() and word not in matched:
            matched.append(word)
    relevance = _relevance(db, row, body, matched, interests, source)
    confirmed_due = _confirmed_due(competition)
    urgency = max(_recency(row), _deadline_urgency(confirmed_due))
    quality = _quality(row, source)
    preference = _preference(row)
    source_url = _source_url(row, competition)
    deadline_status: DeadlineStatus | None = None
    if competition is not None:
        deadline_status = "confirmed" if competition.registration_deadline is not None else "unconfirmed"
    protected = (
        _is_site(source)
        or _is_signed_in(source)
        or row.feedback == "favorite"
        or (confirmed_due is not None and confirmed_due <= utcnow() + PROTECT_DEADLINE_WITHIN)
    )
    return RankComponents(
        relevance=relevance,
        urgency=urgency,
        quality=quality,
        preference=preference,
        matched=matched,
        confirmed_due=confirmed_due,
        source_url=source_url,
        deadline_status=deadline_status,
        protected=protected,
    )


def score_value(components: RankComponents, weights: RankWeights) -> float:
    return (
        weights.alpha * components.relevance
        + weights.beta * components.urgency
        + weights.gamma * components.quality
        + weights.delta * components.preference
    )


def route_for(row: InformationItem, components: RankComponents, score: float) -> RouteName:
    if row.feedback == "not_interested":
        return "filter"
    now = utcnow()
    due = components.confirmed_due
    if due is not None and now <= due <= now + REMIND_WITHIN and components.source_url:
        return "remind"
    if score >= BRIEFING_AT:
        return "briefing"
    if score < FILTER_BELOW and not components.protected:
        return "filter"
    return "display"


def rank_item(
    db: Session,
    row: InformationItem,
    interests: list[str],
    source: InformationSource | None,
    weights: RankWeights | None = None,
) -> tuple[int, RankComponents, RouteName]:
    current = weights or load_weights(db)
    components = measure(db, row, interests, source)
    raw = score_value(components, current)
    return _as_score(raw), components, route_for(row, components, raw)


def adjust_weights(db: Session, action: str, components: RankComponents) -> RankWeights:
    weights = load_weights(db)._asdict()
    if action == "not_interested":
        if components.relevance >= 0.6 and components.urgency < 0.45:
            weights["alpha"] -= WEIGHT_STEP
        if components.quality <= 0.4:
            weights["gamma"] -= WEIGHT_STEP
    elif action in {"favorite", "interested", "registered"}:
        weights["delta"] += WEIGHT_STEP
        if components.urgency >= 0.6:
            weights["beta"] += WEIGHT_STEP
    elif action == "read" and components.urgency >= 0.6:
        weights["beta"] += WEIGHT_STEP
    return save_weights(db, RankWeights(**weights))


def homepage_items(ranked: list[RankedInformation]) -> list[RankedInformation]:
    preferred = [item for item in ranked if item.route in {"remind", "briefing"}]
    rest = [item for item in ranked if item.route == "display"]
    return (preferred + rest)[:HOMEPAGE_LIMIT]


def briefing_lines(ranked: list[RankedInformation]) -> list[str]:
    picked = [item for item in ranked if item.route in {"remind", "briefing"}][:BRIEFING_LIMIT]
    if not picked:
        return []
    parts: list[str] = []
    for item in picked:
        title = item.row.title
        url = item.row.canonical_url
        notes: list[str] = []
        if item.deadline_status == "unconfirmed":
            notes.append("报名截止待确认")
        elif item.row.time_status == "unconfirmed":
            notes.append("时间待确认")
        if url:
            notes.append(url)
        suffix = f"（{'，'.join(notes)}）" if notes else ""
        parts.append(f"{title}{suffix}")
    return ["建议先看的资讯：" + "；".join(parts) + "。"]


def notify_confirmed_deadlines(db: Session) -> int:
    now = utcnow()
    profile_id = db.scalar(select(UserProfile.id).order_by(UserProfile.created_at))
    created = 0
    competitions = db.scalars(select(Competition)).all()
    for competition in competitions:
        item = db.get(InformationItem, competition.information_item_id)
        if item is None or item.feedback == "not_interested":
            continue
        url = _source_url(item, competition)
        if not url:
            continue
        for field, moment, label in (
            ("registration_deadline", competition.registration_deadline, "报名截止"),
            ("event_start", competition.event_start, "开始"),
        ):
            if moment is None:
                continue
            due = as_utc(moment)
            if due < now or due > now + REMIND_WITHIN:
                continue
            dedup_key = f"deadline:{item.id}:{field}:{due.isoformat()}"
            if db.scalar(select(Notification.id).where(Notification.dedup_key == dedup_key)) is not None:
                continue
            db.add(
                Notification(
                    id=str(uuid4()),
                    profile_id=profile_id,
                    kind="deadline",
                    title="临近截止",
                    body=f"{item.title} {label}。原文：{url}",
                    dedup_key=dedup_key,
                    status="pending",
                    created_at=now,
                )
            )
            created += 1
    if created:
        db.commit()
    return created


def active_interests(db: Session) -> list[str]:
    rows = db.scalars(select(UserInterest).where(UserInterest.active.is_(True))).all()
    return [row.value.strip() for row in rows if row.value.strip()]


def _relevance(
    db: Session,
    row: InformationItem,
    body: str,
    matched: list[str],
    interests: list[str],
    source: InformationSource | None,
) -> float:
    if matched:
        relevance = min(1.0, 0.55 + 0.15 * len(matched))
    elif any(term.casefold() in body for term in _profile_terms(db)):
        relevance = 0.60
    elif interests:
        relevance = 0.20
    else:
        relevance = 0.40
    if _is_signed_in(source):
        title = row.title or ""
        if any(word in title for word in KEEP_WORDS):
            relevance = max(relevance, 0.62)
        else:
            relevance = max(relevance, 0.40)
    return relevance


def _profile_terms(db: Session) -> list[str]:
    profile = db.scalar(select(UserProfile).order_by(UserProfile.created_at))
    if profile is None:
        return []
    terms: list[str] = []
    for value in (profile.major, profile.internship_direction, profile.further_study_goal):
        if value and value.strip():
            terms.append(value.strip())
    return terms


def _recency(row: InformationItem) -> float:
    if row.published_at is None:
        return 0.20
    age = utcnow() - as_utc(row.published_at)
    if age <= timedelta(days=1):
        return 1.0
    if age <= timedelta(days=7):
        return 0.75
    if age <= timedelta(days=30):
        return 0.45
    return 0.20


def _confirmed_due(competition: Competition | None) -> datetime | None:
    if competition is None:
        return None
    now = utcnow()
    upcoming: list[datetime] = []
    for moment in (competition.registration_deadline, competition.event_start):
        if moment is None:
            continue
        due = as_utc(moment)
        if due >= now:
            upcoming.append(due)
    if not upcoming:
        return None
    return min(upcoming)


def _deadline_urgency(due: datetime | None) -> float:
    if due is None:
        return 0.0
    delta = due - utcnow()
    if delta <= timedelta(days=3):
        return 1.0
    if delta <= timedelta(days=7):
        return 0.85
    if delta <= timedelta(days=14):
        return 0.70
    if delta <= timedelta(days=30):
        return 0.40
    return 0.20


def _quality(row: InformationItem, source: InformationSource | None) -> float:
    quality = {"high": 1.0, "medium": 0.7, "low": 0.4}.get(row.credibility, 0.2)
    if _is_signed_in(source):
        return max(quality, 0.85)
    if _is_site(source):
        return max(quality, 0.70)
    return quality


def _preference(row: InformationItem) -> float:
    if row.feedback == "favorite":
        return 1.0
    if row.feedback in {"interested", "registered"}:
        return 0.85
    if row.feedback == "not_interested":
        return 0.0
    if row.read_at is not None:
        return 0.40
    return 0.50


def _source_url(row: InformationItem, competition: Competition | None) -> str | None:
    for value in (
        row.canonical_url,
        competition.official_url if competition is not None else None,
        competition.source_url if competition is not None else None,
    ):
        if value and value.strip():
            return value.strip()
    return None


def _as_score(value: float) -> int:
    return max(0, min(100, round(value * 100)))


def _normalize(values: dict[str, float]) -> dict[str, float]:
    clamped = {key: min(WEIGHT_MAX, max(WEIGHT_MIN, float(values[key]))) for key in WEIGHT_KEYS}
    total = sum(clamped.values()) or 1.0
    scaled = {key: clamped[key] / total for key in WEIGHT_KEYS}
    clamped = {key: min(WEIGHT_MAX, max(WEIGHT_MIN, scaled[key])) for key in WEIGHT_KEYS}
    total = sum(clamped.values()) or 1.0
    return {key: round(clamped[key] / total, 4) for key in WEIGHT_KEYS}


def _is_site(source: InformationSource | None) -> bool:
    if source is None or not isinstance(source.config, dict):
        return False
    return source.config.get("kind") == "site"


def _is_signed_in(source: InformationSource | None) -> bool:
    if source is None or not isinstance(source.config, dict):
        return False
    return source.config.get("kind") == "signed-in"
