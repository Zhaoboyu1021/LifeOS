from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ai.briefing import build_briefing
from app.errors import ApiError
from app.information import list_information
from app.ranking import homepage_items
from app.system_calendar import SystemCalendarError, get_writer, replace_confirmed
from app.models import AppSetting, CalendarEvent, TodoItem, UserInterest, UserProfile
from app.recurrence import as_utc, expand_occurrences, ranges_overlap
from app.schemas import (
    DashboardToday,
    IdentityIn,
    InterestIn,
    InterestList,
    InterestOut,
    ProfileOut,
    ProfileUpdate,
    RecognitionSettings,
    SettingsOut,
    SettingsPatch,
)


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def blank(value: str | None) -> str | None:
    if value is None:
        return None
    stripped = value.strip()
    return stripped or None


def get_profile(db: Session) -> UserProfile | None:
    return db.scalar(select(UserProfile).order_by(UserProfile.created_at))


def _interests(db: Session, profile_id: str) -> list[InterestOut]:
    rows = db.scalars(select(UserInterest).where(UserInterest.profile_id == profile_id)).all()
    return [
        InterestOut(id=row.id, kind=row.kind, value=row.value, origin=row.origin, active=row.active)  # type: ignore[arg-type]
        for row in rows
    ]


def to_profile_out(db: Session, profile: UserProfile | None) -> ProfileOut:
    if profile is None:
        return ProfileOut(
            id=None,
            identity_type=None,
            nickname=None,
            school=None,
            major=None,
            grade_level=None,
            education_stage=None,
            internship_direction=None,
            further_study_goal=None,
            push_preferences={},
            reminder_preferences={},
            onboarding_completed=False,
            interests=[],
        )
    return ProfileOut(
        id=profile.id,
        identity_type=profile.identity_type,  # type: ignore[arg-type]
        nickname=profile.nickname,
        school=profile.school,
        major=profile.major,
        grade_level=profile.grade_level,
        education_stage=profile.education_stage,
        internship_direction=profile.internship_direction,
        further_study_goal=profile.further_study_goal,
        push_preferences=profile.push_preferences or {},
        reminder_preferences=profile.reminder_preferences or {},
        onboarding_completed=profile.onboarding_completed,
        interests=_interests(db, profile.id),
    )


def set_identity(db: Session, payload: IdentityIn) -> ProfileOut:
    profile = get_profile(db)
    now = utcnow()
    if profile is None:
        profile = UserProfile(
            id=str(uuid4()),
            identity_type=payload.identity_type,
            nickname=None,
            school=None,
            major=None,
            grade_level=None,
            education_stage=None,
            internship_direction=None,
            further_study_goal=None,
            push_preferences={},
            reminder_preferences={},
            onboarding_completed=payload.identity_type == "professional",
            created_at=now,
            updated_at=now,
        )
        db.add(profile)
    else:
        if profile.onboarding_completed and payload.identity_type is None:
            raise ApiError(409, "conflict", "已进入工作台后不能退回身份选择")
        profile.identity_type = payload.identity_type
        profile.updated_at = now
        if payload.identity_type == "professional":
            profile.onboarding_completed = True
        elif payload.identity_type != "student":
            profile.onboarding_completed = False
    db.commit()
    db.refresh(profile)
    return to_profile_out(db, profile)


def update_profile(db: Session, payload: ProfileUpdate) -> ProfileOut:
    profile = get_profile(db)
    if profile is None or profile.identity_type is None:
        raise ApiError(409, "conflict", "请先选择身份")
    profile.nickname = blank(payload.nickname)
    profile.school = blank(payload.school)
    profile.major = blank(payload.major)
    profile.grade_level = blank(payload.grade_level)
    profile.education_stage = blank(payload.education_stage)
    profile.internship_direction = blank(payload.internship_direction)
    profile.further_study_goal = blank(payload.further_study_goal)
    profile.push_preferences = payload.push_preferences
    profile.reminder_preferences = payload.reminder_preferences
    profile.updated_at = utcnow()
    if payload.complete:
        profile.onboarding_completed = True

    db.query(UserInterest).filter(UserInterest.profile_id == profile.id).delete()
    seen: set[tuple[str, str]] = set()
    for item in payload.interests:
        value = item.value.strip()
        if not value:
            continue
        key = (item.kind, value)
        if key in seen:
            continue
        seen.add(key)
        db.add(
            UserInterest(
                id=str(uuid4()),
                profile_id=profile.id,
                kind=item.kind,
                value=value,
                origin=item.origin,
                active=True,
            )
        )
    db.commit()
    db.refresh(profile)
    return to_profile_out(db, profile)


def list_interests(db: Session) -> InterestList:
    profile = get_profile(db)
    if profile is None:
        return InterestList(items=[])
    return InterestList(items=_interests(db, profile.id))


def add_interest(db: Session, payload: InterestIn) -> InterestOut:
    profile = get_profile(db)
    if profile is None or profile.identity_type is None:
        raise ApiError(409, "conflict", "请先选择身份")
    value = payload.value.strip()
    if not value:
        raise ApiError(422, "validation_error", "标签不能为空")
    existing = db.scalar(
        select(UserInterest).where(
            UserInterest.profile_id == profile.id,
            UserInterest.kind == payload.kind,
            UserInterest.value == value,
        )
    )
    if existing is not None:
        existing.active = True
        existing.origin = payload.origin
        db.commit()
        db.refresh(existing)
        return InterestOut(
            id=existing.id,
            kind=existing.kind,  # type: ignore[arg-type]
            value=existing.value,
            origin=existing.origin,  # type: ignore[arg-type]
            active=existing.active,
        )
    row = UserInterest(
        id=str(uuid4()),
        profile_id=profile.id,
        kind=payload.kind,
        value=value,
        origin=payload.origin,
        active=True,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return InterestOut(id=row.id, kind=row.kind, value=row.value, origin=row.origin, active=row.active)  # type: ignore[arg-type]


def delete_interest(db: Session, interest_id: str) -> None:
    row = db.get(UserInterest, interest_id)
    if row is None:
        raise ApiError(404, "not_found", "没有这个标签")
    db.delete(row)
    db.commit()


def _local_bounds() -> tuple[datetime, datetime, datetime]:
    local_now = datetime.now().astimezone()
    start = local_now.replace(hour=0, minute=0, second=0, microsecond=0)
    end = start + timedelta(days=1)
    horizon = start + timedelta(days=7)
    return start.astimezone(timezone.utc), end.astimezone(timezone.utc), horizon.astimezone(timezone.utc)


def dashboard_today(db: Session) -> DashboardToday:
    profile = get_profile(db)
    start, _day_end, horizon = _local_bounds()
    confirmed = db.scalars(select(CalendarEvent).where(CalendarEvent.status == "confirmed")).all()
    courses: list[dict] = []
    upcoming: list[dict] = []
    for row in confirmed:
        for occ_start, occ_end in expand_occurrences(row.start_at, row.end_at, row.recurrence_rule, start, horizon):
            finish = occ_end or (occ_start + timedelta(hours=1))
            item = {
                "id": f"{row.id}@{occ_start.isoformat()}",
                "title": row.title,
                "event_type": row.event_type,
                "start_at": occ_start,
                "end_at": occ_end,
                "status": row.status,
            }
            if ranges_overlap(occ_start, finish, start, horizon):
                upcoming.append(item)
    upcoming.sort(key=lambda item: item["start_at"])
    now = datetime.now(timezone.utc)
    course_horizon = now + timedelta(days=180)
    for row in confirmed:
        if row.event_type not in {"course", "exam"}:
            continue
        for occ_start, _occ_end in expand_occurrences(row.start_at, row.end_at, row.recurrence_rule, now, course_horizon):
            if as_utc(occ_start) < now:
                continue
            courses.append(
                {
                    "id": f"{row.id}@{occ_start.isoformat()}",
                    "title": row.title,
                    "event_type": row.event_type,
                    "start_at": occ_start,
                    "end_at": _occ_end,
                    "status": row.status,
                }
            )
    courses.sort(key=lambda item: item["start_at"])
    courses = courses[:3]
    todo_rows = db.scalars(select(TodoItem).where(TodoItem.status == "open").order_by(TodoItem.due_at)).all()
    due_todos = []
    for row in todo_rows:
        if row.due_at is None:
            continue
        due_at = as_utc(row.due_at)
        if now <= due_at < horizon:
            due_todos.append((row, due_at))
    info_rows = homepage_items(list_information(db, category=None, query=None, include_hidden=False))
    due_soon = [
        {"id": row.id, "title": row.title, "kind": "todo", "due_at": due_at} for row, due_at in due_todos
    ]
    due_soon.extend(
        {"id": item["id"], "title": item["title"], "kind": "event", "due_at": item["start_at"]}
        for item in upcoming
        if as_utc(item["start_at"]) >= now
    )
    return DashboardToday(
        date=datetime.now().astimezone().date(),
        nickname=profile.nickname if profile else None,
        courses_and_exams=courses,
        todos=[
            {
                "id": row.id,
                "title": row.title,
                "due_at": as_utc(row.due_at) if row.due_at else None,
                "status": row.status,
            }
            for row in todo_rows
        ],
        due_soon=due_soon,
        new_information=[
            {
                "id": item.row.id,
                "title": item.row.title,
                "category": item.row.category,
                "published_at": item.row.published_at,
                "fetched_at": item.row.fetched_at,
                "canonical_url": item.row.canonical_url,
                "route": item.route,
            }
            for item in info_rows
        ],
        briefing=build_briefing(db),
        upcoming_events=upcoming,
    )


def _setting_value(db: Session, key: str) -> dict | None:
    row = db.get(AppSetting, key)
    if row and isinstance(row.value, dict):
        return row.value
    return None


_MODULE_ORDER = ("today", "information", "competitions", "papers", "calendar", "todos", "timer", "documents")


def _default_modules(identity: str | None) -> list[str]:
    if identity == "professional":
        return ["today", "information", "calendar", "todos", "timer", "documents"]
    return list(_MODULE_ORDER)


def _modules(db: Session) -> list[str]:
    stored = _setting_value(db, "modules")
    enabled = stored.get("enabled") if stored else None
    if isinstance(enabled, list):
        chosen = {item for item in enabled if item in _MODULE_ORDER}
        if stored.get("timer_offered") is not True:
            chosen.add("timer")
            items = [item for item in _MODULE_ORDER if item in chosen]
            _write_setting(db, "modules", {"enabled": items, "timer_offered": True}, utcnow())
            db.commit()
            return items
        return [item for item in _MODULE_ORDER if item in chosen]
    profile = get_profile(db)
    identity = profile.identity_type if profile else None
    return _default_modules(identity)


def read_settings(db: Session) -> SettingsOut:
    theme_value = _setting_value(db, "theme")
    theme = "system"
    if theme_value and theme_value.get("theme") in {"light", "dark", "system"}:
        theme = str(theme_value["theme"])
    close_value = _setting_value(db, "window_close")
    window_close = "tray"
    if close_value and close_value.get("behavior") in {"tray", "quit"}:
        window_close = str(close_value["behavior"])
    login_value = _setting_value(db, "open_at_login")
    open_at_login = bool(login_value and login_value.get("enabled") is True)
    calendar_value = _setting_value(db, "system_calendar") or {}
    system_calendar = calendar_value.get("enabled") is True
    calendar_error = calendar_value.get("last_error") if system_calendar else None
    if not isinstance(calendar_error, str) or not calendar_error:
        calendar_error = None
    recognition_value = _setting_value(db, "recognition") or {}
    mode = recognition_value.get("mode")
    if mode not in {"local", "multimodal"}:
        mode = "local"
    base_url = recognition_value.get("base_url")
    model = recognition_value.get("model")
    recognition = RecognitionSettings(
        mode=mode,  # type: ignore[arg-type]
        base_url=base_url if isinstance(base_url, str) and base_url else None,
        model=model if isinstance(model, str) and model else None,
    )
    text_color, text_opacity = _text_style(db)
    return SettingsOut(
        theme=theme,  # type: ignore[arg-type]
        window_close=window_close,  # type: ignore[arg-type]
        open_at_login=open_at_login,
        system_calendar=system_calendar,
        system_calendar_error=calendar_error,
        text_color=text_color,
        text_opacity=text_opacity,
        recognition=recognition,
        modules=_modules(db),  # type: ignore[arg-type]
    )


def _text_style(db: Session) -> tuple[str | None, int]:
    stored = _setting_value(db, "text") or {}
    color = stored.get("color")
    opacity = stored.get("opacity")
    if not isinstance(color, str) or not re.fullmatch(r"#[0-9a-f]{6}", color):
        color = None
    if not isinstance(opacity, int) or isinstance(opacity, bool) or opacity < 20 or opacity > 100:
        opacity = 100
    return color, opacity


def _clean_text_color(value: str | None) -> str | None:
    if value is None or not value.strip():
        return None
    color = value.strip().lower()
    if not re.fullmatch(r"#[0-9a-f]{6}", color):
        raise ApiError(422, "validation_error", "字体颜色需要是 #RRGGBB")
    return color


def _clean_base_url(value: str | None) -> str | None:
    if value is None or not value.strip():
        return None
    parsed = urlparse(value.strip())
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ApiError(422, "validation_error", "模型地址需要是 http 或 https")
    if parsed.username or parsed.password:
        raise ApiError(422, "validation_error", "不要把密钥写进地址")
    return value.strip().rstrip("/")


def _write_setting(db: Session, key: str, value: dict, now: datetime) -> None:
    row = db.get(AppSetting, key)
    if row is None:
        db.add(AppSetting(key=key, value=value, updated_at=now))
        return
    row.value = value
    row.updated_at = now


def _apply_system_calendar(db: Session, enabled: bool, now: datetime) -> None:
    try:
        if enabled:
            replace_confirmed(db)
        else:
            get_writer().remove_all()
    except SystemCalendarError as exc:
        raise ApiError(422, "validation_error", str(exc)) from exc
    _write_setting(db, "system_calendar", {"enabled": enabled, "last_error": None}, now)


def patch_settings(db: Session, payload: SettingsPatch) -> SettingsOut:
    now = utcnow()
    changed = False
    if payload.theme is not None:
        _write_setting(db, "theme", {"theme": payload.theme}, now)
        changed = True
    if payload.window_close is not None:
        _write_setting(db, "window_close", {"behavior": payload.window_close}, now)
        changed = True
    if payload.open_at_login is not None:
        _write_setting(db, "open_at_login", {"enabled": payload.open_at_login}, now)
        changed = True
    if payload.system_calendar is not None:
        _apply_system_calendar(db, payload.system_calendar, now)
        changed = True
    if payload.recognition is not None:
        _write_setting(
            db,
            "recognition",
            {
                "mode": payload.recognition.mode,
                "base_url": _clean_base_url(payload.recognition.base_url),
                "model": blank(payload.recognition.model),
            },
            now,
        )
        changed = True
    if "text_color" in payload.model_fields_set or "text_opacity" in payload.model_fields_set:
        color, opacity = _text_style(db)
        if "text_color" in payload.model_fields_set:
            color = _clean_text_color(payload.text_color)
        if payload.text_opacity is not None:
            if payload.text_opacity < 20 or payload.text_opacity > 100:
                raise ApiError(422, "validation_error", "不透明度需要在 20 到 100 之间")
            opacity = payload.text_opacity
        _write_setting(db, "text", {"color": color, "opacity": opacity}, now)
        changed = True
    if payload.modules is not None:
        unknown = [item for item in payload.modules if item not in _MODULE_ORDER]
        if unknown:
            raise ApiError(422, "validation_error", "有无法放入侧栏的功能")
        _write_setting(
            db,
            "modules",
            {"enabled": [item for item in _MODULE_ORDER if item in set(payload.modules)], "timer_offered": True},
            now,
        )
        changed = True
    if changed:
        db.commit()
    return read_settings(db)
