from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date, datetime, time

DATE_FULL = re.compile(r"(?P<y>20\d{2})\s*年\s*(?P<m>\d{1,2})\s*月\s*(?P<d>\d{1,2})\s*日")
DATE_ISO = re.compile(r"(?P<y>20\d{2})\s*[-/]\s*(?P<m>\d{1,2})\s*[-/]\s*(?P<d>\d{1,2})")
DATE_MONTH_DAY = re.compile(r"(?<!\d)(?P<m>\d{1,2})\s*月\s*(?P<d>\d{1,2})\s*日")
TIME_RANGE = re.compile(
    r"(?P<sh>\d{1,2})\s*[:：]\s*(?P<sm>\d{2})\s*[-–—~到至]+\s*(?P<eh>\d{1,2})\s*[:：]\s*(?P<em>\d{2})"
)
CLOCK = re.compile(r"(?<!\d)(?P<h>\d{1,2})\s*[:：]\s*(?P<m>\d{2})(?!\d)")
LOCATION = re.compile(r"地点\s*[:：]\s*(\S+)")
EXAM_WORDS = ("期末考试", "期中考试", "补考", "随堂测验", "期末", "期中", "随堂")

TITLE_HEADERS = {"课程", "科目", "名称", "考试科目", "课程名称"}
DATE_HEADERS = {"日期", "考试日期"}
START_HEADERS = {"开始", "开始时间"}
END_HEADERS = {"结束", "结束时间"}
TIME_HEADERS = {"时间", "考试时间"}
LOCATION_HEADERS = {"地点", "考场", "教室"}
KIND_HEADERS = {"类型", "考试类型"}


@dataclass
class CandidateDraft:
    title: str
    event_type: str
    event_date: date | None
    start_time: str | None
    end_time: str | None
    location: str | None
    exam_kind: str | None
    date_text: str | None
    needs_review: list[str] = field(default_factory=list)
    excerpt: str = ""
    confidence: float = 0.4
    import_target: str = "todo"


def safe_date(year: int, month: int, day: int) -> date | None:
    try:
        return date(year, month, day)
    except ValueError:
        return None


def clock(hour: int, minute: int) -> str | None:
    if hour > 23 or minute > 59:
        return None
    return f"{hour:02d}:{minute:02d}"


def explicit_date(text: str) -> date | None:
    match = DATE_FULL.search(text) or DATE_ISO.search(text)
    if match is None:
        return None
    return safe_date(int(match.group("y")), int(match.group("m")), int(match.group("d")))


def date_appears(text: str, value: date) -> bool:
    for pattern in (DATE_FULL, DATE_ISO):
        for match in pattern.finditer(text):
            if safe_date(int(match.group("y")), int(match.group("m")), int(match.group("d"))) == value:
                return True
    return False


def _review(draft: CandidateDraft) -> None:
    missing: list[str] = []
    if draft.event_date is None:
        missing.append("date")
    if draft.start_time is None:
        missing.append("start_time")
    if draft.end_time is None:
        missing.append("end_time")
    if not draft.location:
        missing.append("location")
    if (
        draft.start_time
        and draft.end_time
        and draft.end_time <= draft.start_time
    ):
        draft.end_time = None
        if "end_time" not in missing:
            missing.append("end_time")
    draft.needs_review = missing
    draft.import_target = "calendar" if draft.event_date and draft.start_time else "todo"
    draft.confidence = 0.95 if not missing else max(0.25, 0.95 - 0.15 * len(missing))


def _remove(text: str, match: re.Match[str] | None) -> str:
    if match is None:
        return text
    return f"{text[: match.start()]} {text[match.end() :]}"


def parse_free_text(text: str, event_type: str) -> list[CandidateDraft]:
    drafts: list[CandidateDraft] = []
    for raw_line in text.splitlines():
        line = " ".join(raw_line.split())
        if len(line) < 2:
            continue
        draft = _parse_line(line, event_type)
        if draft is not None:
            drafts.append(draft)
    return _unique(drafts)


def _parse_line(line: str, event_type: str) -> CandidateDraft | None:
    working = line
    found = DATE_FULL.search(working) or DATE_ISO.search(working)
    event_date: date | None = None
    date_text: str | None = None
    if found is not None:
        event_date = safe_date(int(found.group("y")), int(found.group("m")), int(found.group("d")))
        date_text = found.group(0)
        working = _remove(working, found)
    else:
        month_day = DATE_MONTH_DAY.search(working)
        if month_day is not None:
            date_text = month_day.group(0)
            working = _remove(working, month_day)

    time_match = TIME_RANGE.search(working)
    start_time: str | None = None
    end_time: str | None = None
    if time_match is not None:
        start_time = clock(int(time_match.group("sh")), int(time_match.group("sm")))
        end_time = clock(int(time_match.group("eh")), int(time_match.group("em")))
        working = _remove(working, time_match)
    else:
        clock_match = CLOCK.search(working)
        if clock_match is not None:
            start_time = clock(int(clock_match.group("h")), int(clock_match.group("m")))
            working = _remove(working, clock_match)

    location_match = LOCATION.search(working)
    location = location_match.group(1) if location_match else None
    if location_match is not None:
        working = _remove(working, location_match)

    exam_kind: str | None = None
    for word in EXAM_WORDS:
        if word in working:
            exam_kind = word
            working = working.replace(word, " ", 1)
            break
    title = " ".join(re.sub(r"[：:]", " ", working).split())
    if len(title) < 2:
        return None
    kind = event_type
    if exam_kind or "考试" in line:
        kind = "exam"
    draft = CandidateDraft(
        title=title[:200],
        event_type=kind,
        event_date=event_date,
        start_time=start_time,
        end_time=end_time,
        location=location[:200] if location else None,
        exam_kind=exam_kind,
        date_text=date_text,
        excerpt=line[:300],
    )
    _review(draft)
    return draft


def headers_match(cells: list[str]) -> dict[str, int] | None:
    mapping: dict[str, int] = {}
    for index, cell in enumerate(cells):
        name = cell.strip()
        if name in TITLE_HEADERS:
            mapping["title"] = index
        elif name in DATE_HEADERS:
            mapping["date"] = index
        elif name in START_HEADERS:
            mapping["start"] = index
        elif name in END_HEADERS:
            mapping["end"] = index
        elif name in TIME_HEADERS:
            mapping["time"] = index
        elif name in LOCATION_HEADERS:
            mapping["location"] = index
        elif name in KIND_HEADERS:
            mapping["kind"] = index
    if "title" not in mapping:
        return None
    return mapping


def parse_table(rows: list[list[object]], event_type: str) -> list[CandidateDraft]:
    if not rows:
        return []
    header = ["" if cell is None else str(cell).strip() for cell in rows[0]]
    mapping = headers_match(header)
    if mapping is None:
        return []
    drafts: list[CandidateDraft] = []
    for row in rows[1:]:
        draft = _parse_row(row, mapping, event_type)
        if draft is not None:
            drafts.append(draft)
    return _unique(drafts)


def _cell(row: list[object], mapping: dict[str, int], key: str) -> object | None:
    index = mapping.get(key)
    if index is None or index >= len(row):
        return None
    return row[index]


def _clock_value(value: object | None) -> str | None:
    if value is None or value == "":
        return None
    if isinstance(value, datetime):
        return clock(value.hour, value.minute)
    if isinstance(value, time):
        return clock(value.hour, value.minute)
    match = CLOCK.search(str(value))
    if match is None:
        return None
    return clock(int(match.group("h")), int(match.group("m")))


def _date_value(value: object | None) -> tuple[date | None, str | None]:
    if value is None or value == "":
        return None, None
    if isinstance(value, datetime):
        return value.date(), value.date().isoformat()
    if isinstance(value, date):
        return value, value.isoformat()
    text = str(value).strip()
    parsed = explicit_date(text)
    if parsed is not None:
        return parsed, text
    if DATE_MONTH_DAY.search(text):
        return None, DATE_MONTH_DAY.search(text).group(0) if DATE_MONTH_DAY.search(text) else text
    return None, text


def _parse_row(row: list[object], mapping: dict[str, int], event_type: str) -> CandidateDraft | None:
    title_value = _cell(row, mapping, "title")
    title = "" if title_value is None else str(title_value).strip()
    if len(title) < 2 or title in TITLE_HEADERS:
        return None
    event_date, date_text = _date_value(_cell(row, mapping, "date"))
    start_time = _clock_value(_cell(row, mapping, "start"))
    end_time = _clock_value(_cell(row, mapping, "end"))
    if start_time is None:
        time_value = _cell(row, mapping, "time")
        if isinstance(time_value, str) and TIME_RANGE.search(time_value):
            matched = TIME_RANGE.search(time_value)
            assert matched is not None
            start_time = clock(int(matched.group("sh")), int(matched.group("sm")))
            end_time = clock(int(matched.group("eh")), int(matched.group("em")))
        else:
            start_time = _clock_value(time_value)
    location_value = _cell(row, mapping, "location")
    location = None if location_value in (None, "") else str(location_value).strip()
    kind_value = _cell(row, mapping, "kind")
    exam_kind = None if kind_value in (None, "") else str(kind_value).strip()
    kind = "exam" if exam_kind or event_type == "exam" else event_type
    excerpt = " ".join("" if cell is None else str(cell).strip() for cell in row if cell not in (None, ""))[:300]
    draft = CandidateDraft(
        title=title[:200],
        event_type=kind,
        event_date=event_date,
        start_time=start_time,
        end_time=end_time,
        location=location[:200] if location else None,
        exam_kind=exam_kind[:40] if exam_kind else None,
        date_text=date_text[:40] if date_text else None,
        excerpt=excerpt,
    )
    _review(draft)
    return draft


def guard_model_date(source: str, proposed: str | None) -> date | None:
    if not proposed:
        return None
    parsed = explicit_date(proposed)
    if parsed is None or not date_appears(source, parsed):
        return None
    return parsed


def _unique(drafts: list[CandidateDraft]) -> list[CandidateDraft]:
    seen: set[tuple[str, str, str]] = set()
    unique: list[CandidateDraft] = []
    for draft in drafts:
        key = (draft.title, draft.event_date.isoformat() if draft.event_date else "", draft.start_time or "")
        if key in seen:
            continue
        seen.add(key)
        unique.append(draft)
    return unique
