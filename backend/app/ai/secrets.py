from __future__ import annotations

import os

_memory_key: str | None = None


def set_model_key(value: str | None) -> None:
    global _memory_key
    cleaned = (value or "").strip()
    _memory_key = cleaned or None


def clear_model_key() -> None:
    set_model_key(None)


def model_key() -> str | None:
    if _memory_key:
        return _memory_key
    env = os.environ.get("LIFEOS_MODEL_API_KEY", "").strip()
    return env or None


def key_is_set() -> bool:
    return model_key() is not None
