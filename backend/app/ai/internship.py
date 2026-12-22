from __future__ import annotations

import logging
import re
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.errors import ApiError
from app.information import search_information
from app.models import Conversation, ConversationMessage, InformationItem, utcnow
from app.services import get_profile

logger = logging.getLogger(__name__)
JOB_LIMIT = 8
_INTENT = ("找", "想", "有没有", "有什么", "推荐", "看看", "搜", "岗位", "招聘")
_NOT_JOB = ("报告", "证明", "鉴定", "总结", "日志", "周记", "通知")
_JOB_KEEP = ("找", "岗位", "招聘")
_OTHER_ASK = ("考试", "待办", "日历", "竞赛", "通知", "奖学金", "课程")
_NOT_MAJOR = ("好", "好的", "嗯", "是", "谢谢", "不用", "算了", "没有", "不知道")
_MAJOR_PREFIX = ("我的专业是", "专业是", "我是", "专业")
_MAJOR_SUFFIX = ("科学与技术", "科学与工程", "技术与应用", "工程技术", "工程", "专业")
_MAJOR_NOISE = (
    "如果",
    "请问",
    "帮我找",
    "帮我",
    "我想找",
    "我想",
    "想找",
    "找一下",
    "寒假",
    "暑假",
    "相关",
    "有什么",
    "有没有",
    "推荐",
    "看看",
)


def reply_for_internship(db: Session, conversation: Conversation, text: str) -> dict | None:
    pending = _pending(db, conversation.id)
    if pending is not None:
        if _wants_internship(text) and not _major_from_text(text):
            return _ask(db, conversation, pending[0])
        if _looks_like_major(text):
            major = _clean_major(text)
            if not major:
                return _ask(db, conversation, pending[0], again=True)
            _resolve(pending[0])
            _save_major(db, major)
            return _search(db, conversation, major)
        return None
    if not _wants_internship(text):
        return None
    major = _major_from_text(text) or _profile_major(db)
    if not major:
        return _ask(db, conversation, None)
    return _search(db, conversation, major)


def _wants_internship(text: str) -> bool:
    if "实习" not in text:
        return False
    if any(word in text for word in _NOT_JOB) and not any(word in text for word in _JOB_KEEP):
        return False
    if any(word in text for word in _INTENT):
        return True
    return len(text.strip()) <= 8


def _looks_like_major(text: str) -> bool:
    cleaned = text.strip()
    if not cleaned or len(cleaned) > 40:
        return False
    if cleaned in _NOT_MAJOR:
        return False
    if any(mark in cleaned for mark in ("？", "?", "吗", "什么", "哪些")):
        return False
    if any(word in cleaned for word in _OTHER_ASK):
        return False
    if _wants_internship(cleaned) and not _major_from_text(cleaned):
        return False
    return True


def _major_from_text(text: str) -> str:
    match = re.search(r"([\u4e00-\u9fffA-Za-z0-9]{2,20})专业", text)
    if match:
        major = _strip_major_noise(match.group(1))
        if 2 <= len(major) <= 20 and not any(word in major for word in _INTENT):
            return major
    if "实习" in text:
        leftover = text
        for word in ("我想找", "帮我找", "想找", "找一下", "找", "实习招聘", "实习生", "实习", "岗位", "的"):
            leftover = leftover.replace(word, "")
        leftover = leftover.strip(" ，。,.!?？")
        if 2 <= len(leftover) <= 20 and not any(word in leftover for word in _INTENT):
            return leftover
    return ""


def _strip_major_noise(value: str) -> str:
    cleaned = value.strip()
    changed = True
    while cleaned and changed:
        changed = False
        for word in _MAJOR_NOISE:
            if cleaned.startswith(word) and len(cleaned) > len(word):
                cleaned = cleaned[len(word) :]
                changed = True
                break
    return cleaned


def _clean_major(text: str) -> str:
    value = " ".join(text.split())
    for prefix in _MAJOR_PREFIX:
        if value.startswith(prefix):
            value = value[len(prefix) :]
            break
    value = value.replace("专业", "").strip(" 的。.!！?？")
    return value[:80]


def _profile_major(db: Session) -> str:
    profile = get_profile(db)
    if profile is None or not profile.major:
        return ""
    return profile.major.strip()


def _save_major(db: Session, major: str) -> None:
    profile = get_profile(db)
    if profile is None or (profile.major or "").strip():
        return
    profile.major = major
    profile.updated_at = utcnow()
    db.commit()


def _pending(db: Session, conversation_id: str) -> tuple[ConversationMessage, dict] | None:
    rows = db.scalars(
        select(ConversationMessage)
        .where(ConversationMessage.conversation_id == conversation_id)
        .order_by(ConversationMessage.created_at)
    ).all()
    for message in reversed(list(rows)):
        if message.role != "assistant" or not isinstance(message.sources, dict):
            continue
        question = message.sources.get("internship_question")
        if isinstance(question, dict) and question.get("resolved") is not True:
            return message, question
    return None


def _resolve(message: ConversationMessage) -> None:
    raw = message.sources if isinstance(message.sources, dict) else {}
    question = raw.get("internship_question")
    if isinstance(question, dict):
        message.sources = {**raw, "internship_question": {**question, "resolved": True}}


def _ask(db: Session, conversation: Conversation, previous: ConversationMessage | None, *, again: bool = False) -> dict:
    if previous is not None:
        _resolve(previous)
    text = "请告诉我你的专业，我再按专业找实习岗位。" if again else "你的专业还没有填写。你的专业是什么？我按专业去找实习岗位。"
    return _reply(db, conversation, text, [], {"waiting": "major", "resolved": False})


def _short_major(major: str) -> str:
    value = major.strip()
    for suffix in _MAJOR_SUFFIX:
        if value.endswith(suffix) and len(value) - len(suffix) >= 2:
            return value[: -len(suffix)]
    if value.endswith("学") and len(value) > 2:
        return value[:-1]
    return value


def _lookup(db: Session, major: str) -> tuple[str | None, str | None, list[InformationItem]]:
    _category, error, note, _inserted, rows = search_information(db, "实习", major=major, role="")
    jobs = [item.row for item in rows if item.row.canonical_url][:JOB_LIMIT]
    return error, note, jobs


def _search(db: Session, conversation: Conversation, major: str) -> dict:
    try:
        error, note, jobs = _lookup(db, major)
        shorter = _short_major(major)
        if not error and not jobs and shorter != major:
            error, note, jobs = _lookup(db, shorter)
            if jobs:
                major = shorter
    except ApiError as exc:
        return _reply(db, conversation, f"实习岗位没有读到。{exc.message}", [], None)
    except Exception:
        logger.exception("internship search failed")
        return _reply(db, conversation, "实习岗位没有读到。", [], None)
    if error:
        return _reply(db, conversation, f"实习岗位没有读到。{error}", [], None)
    if not jobs:
        reason = note or f"按「{major}」暂时没有找到实习岗位。"
        return _reply(db, conversation, reason, [], None)
    lines = [f"按「{major}」找到这些实习岗位："]
    sources: list[dict[str, str]] = []
    for index, row in enumerate(jobs, start=1):
        lines.append(f"{index}. {row.title}")
        url = (row.canonical_url or "").strip()
        if url.startswith(("http://", "https://")):
            sources.append(
                {
                    "source_type": "information",
                    "source_id": row.id,
                    "title": row.title[:300],
                    "url": url[:2000],
                }
            )
    lines.append("下面是对应链接。")
    return _reply(db, conversation, "\n".join(lines), sources, None)


def _reply(
    db: Session,
    conversation: Conversation,
    text: str,
    sources: list[dict[str, str]],
    question: dict | None,
) -> dict:
    payload: dict = {"items": sources}
    if question is not None:
        payload["internship_question"] = question
    message = ConversationMessage(
        id=str(uuid4()),
        conversation_id=conversation.id,
        role="assistant",
        content=text,
        sources=payload,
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
        "sources": sources,
        "confirmations": [],
        "rejected_tools": [],
        "available": True,
        "placement": None,
    }
