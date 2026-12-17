from __future__ import annotations

import json
import logging
import os
import sqlite3
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path
from typing import Protocol

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AppSetting, CalendarEvent, utcnow
from app.recurrence import as_utc

logger = logging.getLogger("lifeos.calendar")

CALENDAR_NAME = "LifeOS"
MARKER = "lifeos-system-calendar"
URL_PREFIX = "lifeos://event/"
SETTING_KEY = "system_calendar"
PERMISSION_MESSAGE = "系统还没有允许 LifeOS 控制「日历」。请在系统设置的隐私与安全性里允许后，再打开一次。"
UNAVAILABLE_MESSAGE = "当前系统还不能写入系统日历。"
FAILED_MESSAGE = "没有写进系统日历。"
TIMEOUT_MESSAGE = "系统日历没有在时间内回应。"

# 日程文字只放在临时文件里，脚本本身不拼接标题。uid 在「日历」里是只读的，所以用 url 认出 LifeOS 写过的条目。
CALENDAR_SCRIPT = """
on run argv
  set modeName to item 1 of argv
  set payloadPath to item 2 of argv
  set payload to ""
  try
    set payload to read (POSIX file payloadPath) as «class utf8»
  end try
  tell application "Calendar"
    if modeName is "remove" then
      my deleteOwnedCalendars()
      return "ok"
    end if
    if modeName is "delete" then
      my deleteEventIds(payload)
      return "ok"
    end if
    set lifeCal to my ownedCalendar()
    my applyRows(lifeCal, payload)
    if modeName is "replace" then my pruneRows(lifeCal, payload)
  end tell
  return "ok"
end run

on ownedCalendar()
  tell application "Calendar"
    repeat with candidate in calendars
      try
        if description of candidate is "lifeos-system-calendar" then return contents of candidate
      end try
    end repeat
    set created to make new calendar with properties {name:"LifeOS", description:"lifeos-system-calendar"}
    set description of created to "lifeos-system-calendar"
    return created
  end tell
end ownedCalendar

on deleteOwnedCalendars()
  tell application "Calendar"
    set doomed to {}
    repeat with candidate in calendars
      try
        if description of candidate is "lifeos-system-calendar" then set end of doomed to contents of candidate
      end try
    end repeat
    repeat with candidate in doomed
      delete candidate
    end repeat
  end tell
end deleteOwnedCalendars

on deleteEventIds(payload)
  tell application "Calendar"
    set lifeCal to missing value
    repeat with candidate in calendars
      try
        if description of candidate is "lifeos-system-calendar" then set lifeCal to contents of candidate
      end try
    end repeat
    if lifeCal is missing value then return
    repeat with rowRef in paragraphs of payload
      set rowText to rowRef as text
      if rowText is not "" then my deleteOne(lifeCal, "lifeos://event/" & rowText)
    end repeat
  end tell
end deleteEventIds

on deleteOne(lifeCal, marker)
  tell application "Calendar"
    repeat with candidate in events of lifeCal
      try
        if url of candidate is marker then
          delete candidate
          return
        end if
      end try
    end repeat
  end tell
end deleteOne

on applyRows(lifeCal, payload)
  repeat with rowRef in paragraphs of payload
    set rowText to rowRef as text
    if rowText is not "" then
      set parts to my splitTabs(rowText)
      if (count of parts) is not 17 then error "bad row"
      my applyOne(lifeCal, parts)
    end if
  end repeat
end applyRows

on applyOne(lifeCal, parts)
  set eventId to item 1 of parts
  set eventTitle to item 2 of parts
  set eventLocation to item 3 of parts
  set eventNotes to item 4 of parts
  set startDate to my makeDate(item 5 of parts, item 6 of parts, item 7 of parts, item 8 of parts, item 9 of parts)
  set endDate to my makeDate(item 10 of parts, item 11 of parts, item 12 of parts, item 13 of parts, item 14 of parts)
  set allDayFlag to ((item 15 of parts) is "1")
  set ruleText to item 16 of parts
  set reminderText to item 17 of parts
  set marker to "lifeos://event/" & eventId
  tell application "Calendar"
    set foundEvent to missing value
    repeat with candidate in events of lifeCal
      try
        if url of candidate is marker then set foundEvent to contents of candidate
      end try
    end repeat
    if foundEvent is missing value then
      set foundEvent to make new event at end of events of lifeCal with properties {summary:eventTitle, start date:startDate, end date:endDate, location:eventLocation, description:eventNotes, url:marker, allday event:allDayFlag}
    else
      set summary of foundEvent to eventTitle
      set start date of foundEvent to startDate
      set end date of foundEvent to endDate
      set location of foundEvent to eventLocation
      set description of foundEvent to eventNotes
      set url of foundEvent to marker
      set allday event of foundEvent to allDayFlag
    end if
    if ruleText is not "" then
      set recurrence of foundEvent to ruleText
    else
      try
        set recurrence of foundEvent to missing value
      end try
    end if
    try
      delete every display alarm of foundEvent
    end try
    if reminderText is not "" then
      make new display alarm at end of display alarms of foundEvent with properties {trigger interval:-(reminderText as integer)}
    end if
  end tell
end applyOne

on pruneRows(lifeCal, payload)
  set keepIds to {}
  repeat with rowRef in paragraphs of payload
    set rowText to rowRef as text
    if rowText is not "" then
      set parts to my splitTabs(rowText)
      if (count of parts) is 17 then set end of keepIds to (item 1 of parts)
    end if
  end repeat
  tell application "Calendar"
    set doomed to {}
    repeat with candidate in events of lifeCal
      try
        set eventUrl to url of candidate
        if eventUrl starts with "lifeos://event/" then
          set eventId to text 16 thru -1 of eventUrl
          if eventId is not in keepIds then set end of doomed to contents of candidate
        end if
      end try
    end repeat
    repeat with candidate in doomed
      delete candidate
    end repeat
  end tell
end pruneRows

on makeDate(yText, mText, dText, hText, minText)
  set resultDate to current date
  set year of resultDate to (yText as integer)
  set month of resultDate to (mText as integer)
  set day of resultDate to (dText as integer)
  set hours of resultDate to (hText as integer)
  set minutes of resultDate to (minText as integer)
  set seconds of resultDate to 0
  return resultDate
end makeDate

on splitTabs(theText)
  set oldDelimiters to AppleScript's text item delimiters
  set AppleScript's text item delimiters to tab
  set parts to text items of theText
  set AppleScript's text item delimiters to oldDelimiters
  return parts
end splitTabs
"""


class SystemCalendarError(Exception):
    pass


@dataclass(frozen=True)
class CalendarSync:
    event_id: str
    title: str
    start: datetime
    end: datetime
    all_day: bool
    location: str
    notes: str
    recurrence_rule: str
    reminder_minutes: int | None


class SystemCalendar(Protocol):
    def upsert(self, record: CalendarSync) -> None: ...

    def delete(self, event_id: str) -> None: ...

    def remove_all(self) -> None: ...

    def replace(self, records: list[CalendarSync]) -> None: ...


class NullCalendar:
    def upsert(self, record: CalendarSync) -> None:
        del record

    def delete(self, event_id: str) -> None:
        del event_id

    def remove_all(self) -> None:
        return

    def replace(self, records: list[CalendarSync]) -> None:
        del records


class UnsupportedCalendar:
    def upsert(self, record: CalendarSync) -> None:
        del record
        raise SystemCalendarError(UNAVAILABLE_MESSAGE)

    def delete(self, event_id: str) -> None:
        del event_id
        raise SystemCalendarError(UNAVAILABLE_MESSAGE)

    def remove_all(self) -> None:
        return

    def replace(self, records: list[CalendarSync]) -> None:
        del records
        raise SystemCalendarError(UNAVAILABLE_MESSAGE)


class AppleScriptCalendar:
    def upsert(self, record: CalendarSync) -> None:
        _run("upsert", encode_records([record]), 25)

    def delete(self, event_id: str) -> None:
        _run("delete", _cell(event_id), 25)

    def remove_all(self) -> None:
        _run("remove", "", 25)

    def replace(self, records: list[CalendarSync]) -> None:
        _run("replace", encode_records(records), 60)


_writer: SystemCalendar | None = None


def use_writer(writer: SystemCalendar | None) -> None:
    global _writer
    _writer = writer


def get_writer() -> SystemCalendar:
    if _writer is not None:
        return _writer
    if sys.platform == "darwin":
        return AppleScriptCalendar()
    return UnsupportedCalendar()


def to_sync(event: CalendarEvent) -> CalendarSync:
    start = as_utc(event.start_at)
    if event.end_at is not None:
        end = as_utc(event.end_at)
    elif event.all_day:
        end = start + timedelta(days=1)
    else:
        end = start + timedelta(hours=1)
    reminder = event.reminder_minutes if isinstance(event.reminder_minutes, int) else None
    return CalendarSync(
        event_id=event.id,
        title=_cell(event.title),
        start=start,
        end=end,
        all_day=bool(event.all_day),
        location=_cell(event.location or ""),
        notes=_cell(event.notes or ""),
        recurrence_rule=event.recurrence_rule or "",
        reminder_minutes=reminder,
    )


def local_parts(value: datetime) -> tuple[int, int, int, int, int]:
    local = as_utc(value).astimezone()
    return local.year, local.month, local.day, local.hour, local.minute


def encode_records(records: list[CalendarSync]) -> str:
    lines: list[str] = []
    for record in records:
        start = local_parts(record.start)
        end = local_parts(record.end)
        reminder = "" if record.reminder_minutes is None else str(record.reminder_minutes)
        fields = [
            _cell(record.event_id),
            _cell(record.title),
            _cell(record.location),
            _cell(record.notes),
            *[str(part) for part in (*start, *end)],
            "1" if record.all_day else "0",
            _cell(record.recurrence_rule),
            reminder,
        ]
        lines.append("\t".join(fields))
    return "\n".join(lines)


def is_enabled(db: Session) -> bool:
    row = db.get(AppSetting, SETTING_KEY)
    return isinstance(row.value, dict) and row.value.get("enabled") is True if row is not None else False


def enabled_in_database(database: Path) -> bool:
    if not database.exists():
        return False
    connection = sqlite3.connect(database)
    try:
        row = connection.execute("select value from app_settings where key = ?", (SETTING_KEY,)).fetchone()
    except sqlite3.Error:
        return False
    finally:
        connection.close()
    if row is None or not isinstance(row[0], str):
        return False
    try:
        value = json.loads(row[0])
    except json.JSONDecodeError:
        return False
    return isinstance(value, dict) and value.get("enabled") is True


def replace_confirmed(db: Session) -> None:
    rows = db.scalars(select(CalendarEvent).where(CalendarEvent.status == "confirmed")).all()
    get_writer().replace([to_sync(row) for row in rows])


def resync_if_enabled(db: Session) -> None:
    if not is_enabled(db):
        return
    try:
        replace_confirmed(db)
    except SystemCalendarError as exc:
        _remember(db, str(exc))
        raise
    _remember(db, None)


def push_one(db: Session, event_id: str) -> str | None:
    event = db.get(CalendarEvent, event_id)
    if event is None or event.status != "confirmed":
        return None
    try:
        get_writer().upsert(to_sync(event))
    except SystemCalendarError as exc:
        return str(exc)
    return None


def push_event(db: Session, event: CalendarEvent) -> str | None:
    if not is_enabled(db):
        return None
    try:
        if event.status == "confirmed":
            get_writer().upsert(to_sync(event))
        else:
            get_writer().delete(event.id)
    except SystemCalendarError as exc:
        _remember(db, str(exc))
        return str(exc)
    _remember(db, None)
    return None


def remove_pushed(db: Session, event_id: str) -> str | None:
    if not is_enabled(db):
        return None
    try:
        get_writer().delete(event_id)
    except SystemCalendarError as exc:
        _remember(db, str(exc))
        return str(exc)
    _remember(db, None)
    return None


def _remember(db: Session, message: str | None) -> None:
    row = db.get(AppSetting, SETTING_KEY)
    if row is None or not isinstance(row.value, dict) or row.value.get("enabled") is not True:
        return
    row.value = {"enabled": True, "last_error": message}
    row.updated_at = utcnow()
    db.commit()


def _cell(value: str) -> str:
    return value.replace("\t", " ").replace("\r", " ").replace("\n", " ")


def _message(stderr: str) -> str:
    if "-1743" in stderr or "Not authorized" in stderr:
        return PERMISSION_MESSAGE
    return FAILED_MESSAGE


def _run(mode: str, payload: str, timeout: int) -> None:
    fd, raw_path = tempfile.mkstemp(prefix="lifeos-cal-", suffix=".txt")
    path = Path(raw_path)
    completed: subprocess.CompletedProcess[str] | None = None
    try:
        os.write(fd, payload.encode("utf-8"))
        os.close(fd)
        fd = -1
        os.chmod(path, 0o600)
        try:
            completed = subprocess.run(
                ["osascript", "-e", CALENDAR_SCRIPT, "--", mode, str(path)],
                capture_output=True,
                text=True,
                timeout=timeout,
                check=False,
            )
        except subprocess.TimeoutExpired as exc:
            raise SystemCalendarError(TIMEOUT_MESSAGE) from exc
        except FileNotFoundError as exc:
            raise SystemCalendarError(UNAVAILABLE_MESSAGE) from exc
    finally:
        if fd >= 0:
            os.close(fd)
        path.unlink(missing_ok=True)
    if completed is None or completed.returncode == 0:
        return
    logger.warning("system calendar sync failed with code %s", completed.returncode)
    raise SystemCalendarError(_message(completed.stderr))
