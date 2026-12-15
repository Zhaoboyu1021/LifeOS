from __future__ import annotations

from collections.abc import Callable
from typing import Protocol

import httpx


class ProviderError(RuntimeError):
    pass


class ChatTransport(Protocol):
    def __call__(self, base_url: str, api_key: str, payload: dict) -> dict: ...


def message_content(body: dict) -> str:
    choices = body.get("choices")
    if not isinstance(choices, list) or not choices or not isinstance(choices[0], dict):
        return ""
    message = choices[0].get("message")
    if not isinstance(message, dict):
        return ""
    content = message.get("content")
    if isinstance(content, list):
        parts: list[str] = []
        for item in content:
            if isinstance(item, str):
                parts.append(item)
            elif isinstance(item, dict) and isinstance(item.get("text"), str):
                parts.append(item["text"])
        content = "\n".join(parts)
    if not isinstance(content, str) or not content.strip():
        reasoning = message.get("reasoning_content")
        content = reasoning if isinstance(reasoning, str) else ""
    return content if isinstance(content, str) else ""


def post_chat(base_url: str, api_key: str, payload: dict) -> dict:
    try:
        response = httpx.post(
            f"{base_url.rstrip('/')}/chat/completions",
            headers={"Authorization": f"Bearer {api_key}"},
            json=payload,
            timeout=httpx.Timeout(20.0, connect=5.0),
        )
        response.raise_for_status()
        result = response.json()
    except Exception as exc:
        raise ProviderError(_safe_failure(exc, api_key)) from None
    if not isinstance(result, dict):
        raise ProviderError("模型没有返回可解析的内容")
    return result


def chat_completion(
    base_url: str,
    api_key: str,
    payload: dict,
    transport: ChatTransport | Callable[..., dict] | None = None,
) -> dict:
    sender = transport or post_chat
    try:
        body = sender(base_url, api_key, payload)
    except ProviderError:
        raise
    except Exception as exc:
        raise ProviderError(_safe_failure(exc, api_key)) from None
    if not isinstance(body, dict):
        raise ProviderError("模型没有返回可解析的内容")
    return body


def _safe_failure(exc: Exception, api_key: str) -> str:
    if isinstance(exc, httpx.HTTPStatusError):
        if exc.response.status_code == 429:
            return "这个模型现在请求太频繁。稍后再问，或在设置里换成别的模型"
        return f"模型返回 {exc.response.status_code}"
    text = str(exc)
    if api_key and api_key in text:
        return "模型没有连上"
    if isinstance(exc, httpx.HTTPError):
        return "模型没有连上"
    return "模型没有连上"
