from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date, datetime, time

DATE_FULL = re.compile(r"(?P<y>20\d{2})\s*年\s*(?P<m>\d{1,2})\s*月\s*(?P<d>\d{1,2})\s*日")
DATE_DOT = re.compile(r"(?P<y>20\d{2})\s*[.．]\s*(?P<m>\d{1,2})\s*[.．]\s*(?P<d>\d{1,2})")
DATE_ISO = re.compile(r"(?P<y>20\d{2})\s*[-/]\s*(?P<m>\d{1,2})\s*[-/]\s*(?P<d>\d{1,2})")
DATE_MONTH_DAY = re.compile(r"(?<!\d)(?P<m>\d{1,2})\s*月\s*(?P<d>\d{1,2})\s*日")
TIME_RANGE = re.compile(
    r"(?P<sh>\d{1,2})\s*[:：]\s*(?P<sm>\d{2})\s*[-–—~－到至]+\s*(?P<eh>\d{1,2})\s*[:：]\s*(?P<em>\d{2})"
)
TIME_RANGE_CN = re.compile(
    r"(?P<sh>\d{1,2})\s*点\s*(?P<sm>\d{1,2})?\s*分?\s*[-–—~－到至]+\s*(?P<eh>\d{1,2})\s*点\s*(?P<em>\d{1,2})?\s*分?"
)
CLOCK = re.compile(r"(?<!\d)(?P<h>\d{1,2})\s*[:：]\s*(?P<m>\d{2})(?!\d)")
_VENUE = (
    r"第\s*\d+\s*考场"
    r"|第\s*[一二三四五六七八九十]+\s*考场"
    r"|[\u4e00-\u9fff]{1,12}(?:楼|馆|厅|室)\s*[A-Za-z]?\d{0,4}"
    r"|[A-Za-z]{1,4}-?\d{2,4}"
)
LABELED_LOCATION = re.compile(
    rf"(?:考试地点|考试教室|考试考场|地点|考场|教室)\s*[:：]?\s*(?P<loc>{_VENUE})"
)
TRAILING_LOCATION = re.compile(rf"(?:^|\s)(?P<loc>{_VENUE})(?:\s+\d{{1,4}})?\s*$")
LEADING_LOCATION = re.compile(rf"^(?P<loc>{_VENUE})\s+(?P<rest>\S.*)$")
VENUE_ONLY = re.compile(rf"(?:{_VENUE})")
WEEKDAY = re.compile(r"[（(]\s*(?:周|星期)[一二三四五六日天]\s*[）)]")
WEEK_SLOT = re.compile(r"[（(]\s*\d+\s*周\s*(?:星期|周)[一二三四五六日天]\s*[）)]")
SEAT = re.compile(r"座位号?\s*[:：]?\s*\d{1,4}")
EXAM_WORDS = ("期末考试", "期中考试", "补考", "随堂测验", "期末", "期中", "随堂")

TITLE_HEADERS = {"课程", "科目", "名称", "考试科目", "课程名称", "科目名称", "课程名", "考试课程"}
DATE_HEADERS = {"日期", "考试日期"}
START_HEADERS = {"开始", "开始时间"}
END_HEADERS = {"结束", "结束时间"}
TIME_HEADERS = {"时间", "考试时间", "起止时间", "时间段"}
LOCATION_HEADERS = {"地点", "考场", "教室", "考试地点", "考试教室", "考试考场"}
KIND_HEADERS = {"类型", "考试类型"}
ROUND_HEADERS = {"考试轮次名称", "考试轮次", "轮次名称", "轮次"}
CREDIT_HEADERS = {"学分"}
CATEGORY_HEADERS = {"类别", "课程类别", "课程性质"}
ASSESS_HEADERS = {"考核方式"}
IGNORED_HEADERS = {"座位", "座位号", "考号", "学号", "姓名", "备注", "序号"}
_HEADER_KINDS = (
    [(header, "title") for header in TITLE_HEADERS]
    + [(header, "date") for header in DATE_HEADERS]
    + [(header, "start") for header in START_HEADERS]
    + [(header, "end") for header in END_HEADERS]
    + [(header, "time") for header in TIME_HEADERS]
    + [(header, "location") for header in LOCATION_HEADERS]
    + [(header, "kind") for header in KIND_HEADERS]
    + [(header, "round") for header in ROUND_HEADERS]
    + [(header, "credit") for header in CREDIT_HEADERS]
    + [(header, "category") for header in CATEGORY_HEADERS]
    + [(header, "assess") for header in ASSESS_HEADERS]
    + [(header, "ignore") for header in IGNORED_HEADERS]
)
_HEADER_KINDS.sort(key=lambda item: len(item[0]), reverse=True)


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
    time_question: str | None = None
    ambiguous_clock: tuple[int, int, int, int] | None = None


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
    match = DATE_FULL.search(text) or DATE_DOT.search(text) or DATE_ISO.search(text)
    if match is None:
        return None
    return safe_date(int(match.group("y")), int(match.group("m")), int(match.group("d")))


def date_appears(text: str, value: date) -> bool:
    for pattern in (DATE_FULL, DATE_DOT, DATE_ISO):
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


def _column_kind(line: str) -> str | None:
    name = line.strip().strip("：:").strip()
    for header, kind in _HEADER_KINDS:
        if name == header:
            return kind
    return None


def _clean_line(line: str) -> str:
    return " ".join(line.split())


def parse_free_text(text: str, event_type: str) -> list[CandidateDraft]:
    lines = [_clean_line(raw) for raw in text.splitlines()]
    lines = [line for line in lines if len(line) >= 2 or _column_kind(line) is not None]
    aligned = _parse_vertical(lines, event_type) or _parse_horizontal(lines, event_type)
    if aligned:
        return _unique(aligned)
    drafts: list[CandidateDraft] = []
    for line in lines:
        if _is_metadata_fragment(line):
            continue
        draft = _parse_line(line, event_type)
        if draft is not None:
            drafts.append(draft)
    return _unique(drafts)


def _is_metadata_fragment(line: str) -> bool:
    compact = line.strip()
    if re.fullmatch(r"\d+(?:\.\d+)?", compact):
        return True
    if not re.match(r"^\d+(?:\.\d+)?(?:\s*学分)?\s+\S", compact):
        return False
    return any(word in compact for word in ("课程", "必修", "选修", "通识", "分流", "学分"))


def _parse_vertical(lines: list[str], event_type: str) -> list[CandidateDraft] | None:
    columns: list[tuple[str, list[str]]] = []
    kind: str | None = None
    values: list[str] = []
    started = False
    for line in lines:
        header = _column_kind(line)
        if header is not None:
            if started and kind is not None:
                columns.append((kind, values))
            kind = header
            values = []
            started = True
            continue
        if started:
            values.append(line)
    if started and kind is not None:
        columns.append((kind, values))
    useful = [(column_kind, column_values) for column_kind, column_values in columns if column_kind != "ignore"]
    if len(useful) < 2 or not any(column_kind == "title" for column_kind, _values in useful):
        return None
    lengths = {len(column_values) for _column_kind, column_values in columns}
    if len(lengths) != 1:
        return None
    count = lengths.pop()
    if count < 1:
        return None
    drafts: list[CandidateDraft] = []
    for index in range(count):
        fields = {column_kind: column_values[index] for column_kind, column_values in useful}
        draft = _compose_row(fields, event_type)
        if draft is not None:
            drafts.append(draft)
    if len(drafts) != count:
        return None
    return drafts


def _parse_horizontal(lines: list[str], event_type: str) -> list[CandidateDraft] | None:
    for index, line in enumerate(lines):
        tokens = line.split()
        kinds = [_column_kind(token) for token in tokens]
        if len(tokens) < 2 or not all(kinds) or "title" not in kinds:
            continue
        if not any(kind in {"date", "time", "start", "location"} for kind in kinds):
            continue
        drafts: list[CandidateDraft] = []
        aligned = True
        for row_line in lines[index + 1 :]:
            if _column_kind(row_line) is not None:
                break
            cells = row_line.split()
            if len(cells) != len(kinds):
                aligned = False
                break
            fields: dict[str, str] = {}
            for column_kind, cell in zip(kinds, cells, strict=True):
                if column_kind in {None, "ignore"}:
                    continue
                assert column_kind is not None
                fields[column_kind] = f"{fields[column_kind]} {cell}".strip() if column_kind in fields else cell
            draft = _compose_row(fields, event_type)
            if draft is None:
                aligned = False
                break
            drafts.append(draft)
        if aligned and drafts:
            return drafts
    return None


def _compose_row(fields: dict[str, str], event_type: str) -> CandidateDraft | None:
    title = fields.get("title", "").strip()
    if len(title) < 2 or _column_kind(title) is not None:
        return None
    pieces = [title]
    if fields.get("date"):
        pieces.append(fields["date"])
    start = fields.get("start", "").strip()
    end = fields.get("end", "").strip()
    when = fields.get("time", "").strip()
    if when:
        pieces.append(when)
    elif start and end:
        pieces.append(f"{start}-{end}")
    elif start:
        pieces.append(start)
    draft = _parse_line(" ".join(pieces), event_type)
    if draft is None:
        return None
    _apply_side_fields(draft, fields)
    return draft


def _excerpt_for(fields: dict[str, str]) -> str:
    parts: list[str] = []
    credit = fields.get("credit", "").strip()
    category = fields.get("category", "").strip()
    round_name = fields.get("round", "").strip()
    if credit and _column_kind(credit) is None:
        parts.append(credit if "学分" in credit else f"{credit}学分")
    if category and _column_kind(category) is None:
        parts.append(category)
    if round_name and _column_kind(round_name) is None:
        parts.append(round_name)
    return " ".join(parts)[:300]


def _apply_side_fields(draft: CandidateDraft, fields: dict[str, str], *, replace_excerpt: bool = True) -> None:
    location = fields.get("location", "").strip()
    if location and _column_kind(location) is None and (replace_excerpt or not draft.location):
        draft.location = location[:200]
    excerpt = _excerpt_for(fields)
    if excerpt:
        if replace_excerpt or not draft.excerpt:
            draft.excerpt = excerpt
        elif excerpt not in draft.excerpt:
            draft.excerpt = f"{draft.excerpt} {excerpt}".strip()[:300]
    round_name = fields.get("round", "")
    assess = fields.get("assess", "")
    if "考试" in round_name or "考试" in assess or "考查" in assess:
        draft.event_type = "exam"
    _review(draft)


def _minute(value: str | None) -> int:
    if not value:
        return 0
    return int(value)


def _extract_location(working: str) -> tuple[str | None, str]:
    labeled = LABELED_LOCATION.search(working)
    if labeled is not None:
        return labeled.group("loc"), _remove(working, labeled)
    trailing = TRAILING_LOCATION.search(working)
    if trailing is not None and trailing.start() > 0:
        return trailing.group("loc"), _remove(working, trailing)
    leading = LEADING_LOCATION.search(working)
    if leading is not None and len(_clean_line(leading.group("rest"))) >= 2:
        return leading.group("loc"), leading.group("rest")
    return None, working


def _parse_line(line: str, event_type: str) -> CandidateDraft | None:
    if _column_kind(line) is not None or _is_metadata_fragment(line):
        return None
    working = WEEK_SLOT.sub(" ", line)
    working = WEEKDAY.sub(" ", working)
    working = SEAT.sub(" ", working)
    found = DATE_FULL.search(working) or DATE_DOT.search(working) or DATE_ISO.search(working)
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

    time_match = TIME_RANGE.search(working) or TIME_RANGE_CN.search(working)
    start_time: str | None = None
    end_time: str | None = None
    if time_match is not None:
        start_time = clock(int(time_match.group("sh")), _minute(time_match.group("sm")))
        end_time = clock(int(time_match.group("eh")), _minute(time_match.group("em")))
        working = _remove(working, time_match)
    else:
        clocks = list(CLOCK.finditer(working))
        if len(clocks) >= 2:
            start_time = clock(int(clocks[0].group("h")), int(clocks[0].group("m")))
            end_time = clock(int(clocks[1].group("h")), int(clocks[1].group("m")))
            if start_time and end_time:
                working = _remove(working, clocks[1])
                working = _remove(working, clocks[0])
            else:
                start_time = None
                end_time = None
        elif len(clocks) == 1:
            start_time = clock(int(clocks[0].group("h")), int(clocks[0].group("m")))
            working = _remove(working, clocks[0])

    location, working = _extract_location(working)

    exam_kind: str | None = None
    for word in EXAM_WORDS:
        if word in working:
            exam_kind = word
            working = working.replace(word, " ", 1)
            break
    title = " ".join(re.sub(r"[：:]", " ", working).split())
    if len(title) < 2 or VENUE_ONLY.fullmatch(title):
        return None
    kind = event_type
    if exam_kind or "考试" in line or "考场" in line:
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
        elif name in ROUND_HEADERS:
            mapping["round"] = index
        elif name in CREDIT_HEADERS:
            mapping["credit"] = index
        elif name in CATEGORY_HEADERS:
            mapping["category"] = index
        elif name in ASSESS_HEADERS:
            mapping["assess"] = index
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
    time_value = _cell(row, mapping, "time")
    time_text = "" if time_value in (None, "") else str(time_value).strip()
    if start_time is None and time_text:
        matched = TIME_RANGE.search(time_text)
        if matched is not None:
            start_time = clock(int(matched.group("sh")), int(matched.group("sm")))
            end_time = clock(int(matched.group("eh")), int(matched.group("em")))
        else:
            start_time = _clock_value(time_text)
    if event_date is None and time_text:
        parsed_date, parsed_text = _date_value(time_text)
        event_date = parsed_date
        date_text = date_text or parsed_text
    location_value = _cell(row, mapping, "location")
    location = None if location_value in (None, "") else str(location_value).strip()
    kind_value = _cell(row, mapping, "kind")
    exam_kind = None if kind_value in (None, "") else str(kind_value).strip()
    side = {
        "credit": "" if _cell(row, mapping, "credit") in (None, "") else str(_cell(row, mapping, "credit")).strip(),
        "category": "" if _cell(row, mapping, "category") in (None, "") else str(_cell(row, mapping, "category")).strip(),
        "round": "" if _cell(row, mapping, "round") in (None, "") else str(_cell(row, mapping, "round")).strip(),
        "assess": "" if _cell(row, mapping, "assess") in (None, "") else str(_cell(row, mapping, "assess")).strip(),
        "location": location or "",
    }
    kind = "exam" if exam_kind or event_type == "exam" else event_type
    excerpt = _excerpt_for(side) or " ".join(
        "" if cell is None else str(cell).strip() for cell in row if cell not in (None, "")
    )[:300]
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
    _apply_side_fields(draft, side)
    if exam_kind:
        draft.exam_kind = exam_kind[:40]
    if kind == "exam":
        draft.event_type = "exam"
    return draft


def text_from_cells(cells: list[tuple[str, float, float, float, float]]) -> str:
    usable = [cell for cell in cells if cell[0].strip()]
    if len(usable) < 2:
        return usable[0][0] if usable else ""
    rows = _cluster_rows(usable)
    return "\n".join(" ".join(cell[0] for cell in row) for row in rows)


def drafts_from_cells(
    cells: list[tuple[str, float, float, float, float]],
    event_type: str,
) -> list[CandidateDraft]:
    usable = [cell for cell in cells if cell[0].strip()]
    if len(usable) < 2:
        return []
    rows = _cluster_rows(usable)
    header_at = _header_row(rows)
    if header_at is None:
        return []
    drafts: list[CandidateDraft] = []
    for row in rows[header_at + 1 :]:
        fields = _fields_by_position(rows[header_at], row)
        title = fields.get("title", "").strip()
        if len(title) < 2 or _column_kind(title) is not None:
            if drafts:
                _merge_side_fields(drafts[-1], fields)
            continue
        draft = _compose_row(fields, event_type)
        if draft is not None:
            drafts.append(draft)
    return _unique(drafts)


def _center_x(cell: tuple[str, float, float, float, float]) -> float:
    return cell[1] + cell[3] / 2


def _center_y(cell: tuple[str, float, float, float, float]) -> float:
    return cell[2] + cell[4] / 2


def _cluster_rows(
    cells: list[tuple[str, float, float, float, float]],
) -> list[list[tuple[str, float, float, float, float]]]:
    ordered = sorted(cells, key=lambda cell: (-_center_y(cell), cell[1]))
    rows: list[list[tuple[str, float, float, float, float]]] = []
    for cell in ordered:
        if rows and _same_band(rows[-1], cell):
            rows[-1].append(cell)
        else:
            rows.append([cell])
    for row in rows:
        row.sort(key=lambda item: item[1])
    return rows


def _same_band(
    row: list[tuple[str, float, float, float, float]],
    cell: tuple[str, float, float, float, float],
) -> bool:
    mid = sum(_center_y(item) for item in row) / len(row)
    height = sum(item[4] for item in row) / len(row)
    return abs(_center_y(cell) - mid) <= max(height, cell[4]) * 0.8


def _header_row(rows: list[list[tuple[str, float, float, float, float]]]) -> int | None:
    for index, row in enumerate(rows):
        kinds = {_column_kind(cell[0]) for cell in row}
        if "title" in kinds and kinds & {"time", "location", "date"}:
            return index
    return None


def _fields_by_position(
    header: list[tuple[str, float, float, float, float]],
    row: list[tuple[str, float, float, float, float]],
) -> dict[str, str]:
    anchors = [(_center_x(cell), kind) for cell in header if (kind := _column_kind(cell[0])) not in {None, "ignore"}]
    anchors.sort()
    if not anchors:
        return {}
    fields: dict[str, list[str]] = {}
    for cell in row:
        text = cell[0].strip()
        if not text or _column_kind(text) is not None:
            continue
        center = _center_x(cell)
        kind = anchors[-1][1]
        for index, (anchor, column_kind) in enumerate(anchors):
            left = -1.0 if index == 0 else (anchors[index - 1][0] + anchor) / 2
            right = 2.0 if index + 1 == len(anchors) else (anchor + anchors[index + 1][0]) / 2
            if left <= center < right:
                kind = column_kind
                break
        fields.setdefault(kind, []).append(text)
    return {key: " ".join(parts) for key, parts in fields.items()}


def _merge_side_fields(draft: CandidateDraft, fields: dict[str, str]) -> None:
    when = fields.get("time", "").strip()
    if when and not draft.start_time:
        parsed = _parse_line(f"占位 {when}", draft.event_type)
        if parsed is not None:
            draft.event_date = draft.event_date or parsed.event_date
            draft.date_text = draft.date_text or parsed.date_text
            draft.start_time = draft.start_time or parsed.start_time
            draft.end_time = draft.end_time or parsed.end_time
    _apply_side_fields(draft, fields, replace_excerpt=False)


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
