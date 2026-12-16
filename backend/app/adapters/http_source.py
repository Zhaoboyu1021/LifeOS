from __future__ import annotations

import ipaddress
from urllib.parse import urlencode, urlparse

import httpx

USER_AGENT = "LifeOS/1.0 (local; public sources only)"
MAX_BYTES = 3_000_000


class FetchError(RuntimeError):
    pass


def _blocked_host(host: str) -> bool:
    if host == "localhost" or host.endswith(".localhost"):
        return True
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        return False
    return (
        address.is_private
        or address.is_loopback
        or address.is_link_local
        or address.is_multicast
        or address.is_reserved
        or address.is_unspecified
    )


def require_public_http(url: str) -> str:
    parsed = urlparse(url.strip())
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise FetchError("只接受公开的 http 或 https 地址")
    if parsed.username or parsed.password:
        raise FetchError("地址里不能带账号或密钥")
    host = parsed.hostname.rstrip(".").lower()
    if _blocked_host(host):
        raise FetchError("不采集本机或内网地址")
    return url.strip()


def internship_listing_url(major: str, role: str) -> str:
    keyword = " ".join(part for part in (role.strip(), major.strip()) if part)
    if not keyword:
        raise FetchError("请填写专业或岗位")
    return "https://www.shixiseng.com/interns?" + urlencode({"keyword": keyword, "type": "intern"})


def web_search_url(query: str) -> str:
    text = " ".join(query.split())
    if not text:
        raise FetchError("请填写要搜索的词")
    return "https://cn.bing.com/search?" + urlencode({"q": text, "format": "rss"})


def arxiv_query_url(endpoint: str, config: dict) -> str:
    base = require_public_http(endpoint)
    query = str(config.get("search_query") or "").strip() or "cat:cs.AI"
    try:
        count = int(config.get("max_results") or 10)
    except (TypeError, ValueError):
        count = 10
    params = urlencode(
        {
            "search_query": query,
            "start": 0,
            "max_results": min(max(count, 1), 20),
            "sortBy": "submittedDate",
            "sortOrder": "descending",
        }
    )
    separator = "&" if "?" in base else "?"
    return f"{base}{separator}{params}"


def _fetch(url: str) -> httpx.Response:
    target = require_public_http(url)
    timeout = httpx.Timeout(20.0, connect=8.0)
    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "application/atom+xml, application/rss+xml, application/xml, text/html;q=0.8, application/pdf;q=0.7, */*;q=0.5",
    }
    last_error: Exception | None = None
    for _attempt in range(2):
        try:
            with httpx.Client(timeout=timeout, follow_redirects=True, trust_env=False) as client:
                response = client.get(target, headers=headers)
                require_public_http(str(response.url))
                response.raise_for_status()
        except FetchError:
            raise
        except httpx.HTTPStatusError as exc:
            raise FetchError(f"来源返回 {exc.response.status_code}，已保留原来的条目") from exc
        except (httpx.ConnectTimeout, httpx.ConnectError, httpx.ReadTimeout) as exc:
            last_error = exc
            continue
        except httpx.HTTPError as exc:
            raise FetchError("来源暂时连不上，已保留原来的条目") from exc
        if len(response.content) > MAX_BYTES:
            raise FetchError("响应超过 3 MB，没有写入新条目")
        return response
    raise FetchError("来源暂时连不上，已保留原来的条目") from last_error


def http_get(url: str) -> str:
    return _fetch(url).text


def http_get_bytes(url: str) -> bytes:
    return _fetch(url).content
