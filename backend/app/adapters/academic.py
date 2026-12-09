from __future__ import annotations

from typing import Protocol


class AcademicSystemConnector(Protocol):
    def describe(self) -> str: ...


class UnavailableAcademicSystemConnector:
    """教务系统连接只保留接口。这里不读取账号、密码、验证码或 Cookie。"""

    def describe(self) -> str:
        return "教务系统连接尚未实现，不会收集账号、密码、验证码或 Cookie。"
