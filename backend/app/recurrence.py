from __future__ import annotations

from datetime import datetime, timedelta, timezone

RULES = frozenset({"FREQ=DAILY", "FREQ=WEEKLY", "FREQ=MONTHLY"})


def as_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def add_months(value: datetime, months: int) -> datetime:
    index = value.month - 1 + months
    year = value.year + index // 12
    month = index % 12 + 1
    if month == 2:
        leap = year % 4 == 0 and (year % 100 != 0 or year % 400 == 0)
        last_day = 29 if leap else 28
    elif month in {4, 6, 9, 11}:
        last_day = 30
    else:
        last_day = 31
    return value.replace(year=year, month=month, day=min(value.day, last_day))


def ranges_overlap(left_start: datetime, left_end: datetime, right_start: datetime, right_end: datetime) -> bool:
    return left_start < right_end and right_start < left_end


def next_occurrence(value: datetime, rule: str) -> datetime:
    value = as_utc(value)
    if rule not in RULES:
        return value
    return _shift(value, rule, 1)


def _shift(origin: datetime, rule: str, index: int) -> datetime:
    if rule == "FREQ=DAILY":
        return origin + timedelta(days=index)
    if rule == "FREQ=WEEKLY":
        return origin + timedelta(weeks=index)
    return add_months(origin, index)


def expand_occurrences(
    start: datetime,
    end: datetime | None,
    rule: str | None,
    window_start: datetime,
    window_end: datetime,
    limit: int = 400,
) -> list[tuple[datetime, datetime | None]]:
    start = as_utc(start)
    end = as_utc(end) if end else None
    window_start = as_utc(window_start)
    window_end = as_utc(window_end)
    if window_end <= window_start:
        return []
    has_end = end is not None and end > start
    duration = (end - start) if has_end else timedelta(hours=1)
    normalized = rule if rule in RULES else None

    def emit(occ_start: datetime) -> tuple[datetime, datetime | None]:
        return occ_start, occ_start + duration if has_end else None

    def overlaps(occ_start: datetime) -> bool:
        return ranges_overlap(occ_start, occ_start + duration, window_start, window_end)

    if normalized is None:
        return [emit(start)] if overlaps(start) else []

    index = 0
    if start + duration <= window_start:
        if normalized == "FREQ=DAILY":
            index = max(0, (window_start - start).days - 1)
        elif normalized == "FREQ=WEEKLY":
            index = max(0, ((window_start - start).days // 7) - 1)
        else:
            index = max(0, (window_start.year - start.year) * 12 + window_start.month - start.month - 1)

    found: list[tuple[datetime, datetime | None]] = []
    for _ in range(limit):
        occ_start = _shift(start, normalized, index)
        if occ_start >= window_end:
            break
        if overlaps(occ_start):
            found.append(emit(occ_start))
        index += 1
    return found
