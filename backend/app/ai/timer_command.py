from __future__ import annotations

import re
from uuid import uuid4

from sqlalchemy.orm import Session

from app.models import Conversation, ConversationMessage, utcnow

_MAX_MINUTES = 180
_CN = {"零": 0, "一": 1, "二": 2, "两": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}
_ASK = re.compile(r"倒计时|计时器|番茄钟|番茄时钟")
_COUNTDOWN = re.compile(r"(倒计时|计时).{0,12}(\d{1,3}|[零一二两三四五六七八九十百]+).{0,2}(分钟|分|小时|钟头)")
_COUNTDOWN_TAIL = re.compile(r"(\d{1,3}|[零一二两三四五六七八九十百]+).{0,2}(分钟|分|小时|钟头).{0,12}(倒计时|计时)")
_HELP = re.compile(r"(帮我|给我|设置|开始|来一个).{0,8}(倒计时|计时)")
_PAUSE = re.compile(r"(暂停|停下|停止).{0,6}(计时|倒计时|时钟)|(计时|倒计时).{0,6}(暂停|停下|停止)")
_RESUME = re.compile(r"(继续|恢复).{0,6}(计时|倒计时)|(计时|倒计时).{0,6}(继续|恢复)")
_RESET = re.compile(r"(重置|重新开始).{0,6}(计时|倒计时)|(计时|倒计时).{0,6}(重置|重新开始)")
_HALF_HOUR = re.compile(r"半个?小时|半个?钟头")
_HOUR_HALF = re.compile(r"(\d{1,3}|[零一二两三四五六七八九十]+)\s*个?半\s*(?:小时|钟头)")
_MINUTES = re.compile(r"(\d{1,3}|[零一二两三四五六七八九十百]+)\s*(?:分钟|分)")
_SECONDS_ONLY = re.compile(r"(\d{1,4}|[零一二两三四五六七八九十]+)\s*秒")
_HOUR_ONLY = re.compile(r"(\d{1,3}|[零一二两三四五六七八九十]+)\s*(?:个)?\s*(?:小时|钟头)")


def reply_for_timer(db: Session, conversation: Conversation, text: str) -> dict | None:
    command = timer_command(text)
    if command is None:
        return None
    if command == "ask":
        return _reply(db, conversation, "要倒计时多久？可以说 10 分钟。", None)
    if command == "too_short":
        return _reply(db, conversation, "计时按整分钟，最短 1 分钟。", None)
    if command == "too_long":
        return _reply(db, conversation, "计时最长 180 分钟。", None)
    action = command["action"]
    minutes = command.get("minutes")
    if action == "start" and isinstance(minutes, int):
        answer = f"已开始 {minutes} 分钟倒计时。"
    elif action == "pause":
        answer = "已暂停计时。"
    elif action == "resume":
        answer = "已继续计时。"
    else:
        answer = "已重置计时。"
    return _reply(db, conversation, answer, command)


def timer_command(text: str) -> dict | str | None:
    cleaned = re.sub(r"\s+", "", text)
    if not cleaned:
        return None
    wants = _wants_countdown(cleaned)
    if wants and _SECONDS_ONLY.search(cleaned) and not _MINUTES.search(cleaned) and not _HOUR_ONLY.search(cleaned) and not _HALF_HOUR.search(cleaned):
        return "too_short"
    if wants:
        minutes = _minutes(cleaned)
        if minutes is not None:
            if minutes < 1:
                return "too_short"
            if minutes > _MAX_MINUTES:
                return "too_long"
            return {"action": "start", "minutes": minutes}
    if _RESET.search(cleaned):
        return {"action": "reset"}
    if _PAUSE.search(cleaned):
        return {"action": "pause"}
    if _RESUME.search(cleaned):
        return {"action": "resume"}
    if wants:
        return "ask"
    return None


def _wants_countdown(text: str) -> bool:
    if _ASK.search(text) and (_HELP.search(text) or _COUNTDOWN.search(text) or _COUNTDOWN_TAIL.search(text) or _HALF_HOUR.search(text)):
        return True
    if _HELP.search(text):
        return True
    return bool(_COUNTDOWN.search(text) or _COUNTDOWN_TAIL.search(text))


def _minutes(text: str) -> int | None:
    if _HALF_HOUR.search(text) and not _HOUR_HALF.search(text):
        return 30
    half = _HOUR_HALF.search(text)
    if half:
        hours = _number(half.group(1))
        if hours is None:
            return None
        return hours * 60 + 30
    both = re.search(
        r"(\d{1,3}|[零一二两三四五六七八九十]+)\s*(?:个)?\s*(?:小时|钟头)\s*(\d{1,3}|[零一二两三四五六七八九十]+)\s*(?:分钟|分)",
        text,
    )
    if both:
        hours = _number(both.group(1))
        minutes = _number(both.group(2))
        if hours is None or minutes is None:
            return None
        return hours * 60 + minutes
    hours = _HOUR_ONLY.search(text)
    if hours:
        value = _number(hours.group(1))
        return None if value is None else value * 60
    minutes = _MINUTES.search(text)
    if minutes:
        return _number(minutes.group(1))
    return None


def _number(token: str) -> int | None:
    if token.isdigit():
        return int(token)
    if token == "十":
        return 10
    if token == "百":
        return 100
    if "百" in token:
        left, right = token.split("百", 1)
        hundreds = _CN.get(left, -1) if left else 1
        if hundreds < 0:
            return None
        if right == "":
            return hundreds * 100
        if right.startswith("零"):
            right = right[1:]
        tail = _number(right) if right else 0
        if tail is None:
            return None
        return hundreds * 100 + tail
    if "十" in token:
        left, right = token.split("十", 1)
        tens = 1 if left == "" else _CN.get(left, -1)
        ones = 0 if right == "" else _CN.get(right, -1)
        if tens < 0 or ones < 0:
            return None
        return tens * 10 + ones
    if len(token) == 1 and token in _CN:
        return _CN[token]
    return None


def _reply(db: Session, conversation: Conversation, text: str, command: dict | None) -> dict:
    message = ConversationMessage(
        id=str(uuid4()),
        conversation_id=conversation.id,
        role="assistant",
        content=text,
        sources={"items": []},
        created_at=utcnow(),
    )
    db.add(message)
    conversation.updated_at = message.created_at
    db.commit()
    db.refresh(message)
    return {
        "conversation_id": conversation.id,
        "message_id": message.id,
        "answer": text,
        "sources": [],
        "confirmations": [],
        "rejected_tools": [],
        "available": True,
        "placement": None,
        "timer": command,
    }
