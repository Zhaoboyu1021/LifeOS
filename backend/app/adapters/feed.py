from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import datetime
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from urllib.parse import urljoin, urlparse
import xml.etree.ElementTree as ET

ATOM = "http://www.w3.org/2005/Atom"
ARXIV = "http://arxiv.org/schemas/atom"
ARXIV_ID = re.compile(r"(\d{4}\.\d{4,5})(?:v\d+)?")
FULL_DATE = re.compile(r"(20\d{2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日|(20\d{2})-(\d{2})-(\d{2})")
DEADLINE_WORDS = ("报名截止", "截止报名", "报名结束")
START_WORDS = ("开赛", "比赛开始", "竞赛开始", "比赛时间")


class FeedError(ValueError):
    pass


@dataclass
class RawItem:
    external_id: str
    title: str
    summary: str | None
    canonical_url: str | None
    published_at: datetime | None
    arxiv_id: str | None = None
    authors: str | None = None
    direction: str | None = None
    registration_deadline: datetime | None = None
    event_start: datetime | None = None
    field_status: list[str] = field(default_factory=list)


class _Text(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.parts: list[str] = []

    def handle_data(self, data: str) -> None:
        self.parts.append(data)


def plain_text(value: str) -> str:
    parser = _Text()
    parser.feed(value)
    parser.close()
    return " ".join("".join(parser.parts).split())


def clip(value: str | None, limit: int = 400) -> str | None:
    if not value:
        return None
    text = " ".join(value.split())
    if not text:
        return None
    return text[:limit]


def arxiv_id_from(value: str | None) -> str | None:
    if not value:
        return None
    match = ARXIV_ID.search(value)
    return match.group(1) if match else None


def parse_timestamp(value: str | None) -> datetime | None:
    if not value or not value.strip():
        return None
    text = value.strip()
    try:
        return datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        pass
    try:
        parsed = parsedate_to_datetime(text)
    except (TypeError, ValueError):
        return None
    return parsed


def _safe_date(year: int, month: int, day: int) -> datetime | None:
    try:
        return datetime(year, month, day).astimezone()
    except ValueError:
        return None


def _full_date(text: str) -> datetime | None:
    match = FULL_DATE.search(text)
    if match is None:
        return None
    if match.group(1):
        year, month, day = int(match.group(1)), int(match.group(2)), int(match.group(3))
    else:
        year, month, day = int(match.group(4)), int(match.group(5)), int(match.group(6))
    return _safe_date(year, month, day)


def explicit_dates(text: str) -> tuple[datetime | None, datetime | None]:
    deadline = None
    start = None
    for match in FULL_DATE.finditer(text):
        window = text[max(0, match.start() - 24) : match.start()]
        found = _full_date(match.group(0))
        if found is None:
            continue
        if any(word in window for word in DEADLINE_WORDS):
            deadline = found
        if any(word in window for word in START_WORDS):
            start = found
    return deadline, start


def parse_feed(payload: str, limit: int = 20) -> list[RawItem]:
    try:
        root = ET.fromstring(payload)
    except ET.ParseError as exc:
        raise FeedError("来源没有返回可解析的 RSS 或 Atom") from exc
    if root.tag == f"{{{ATOM}}}feed":
        items = [_atom_entry(entry) for entry in root.findall(f"{{{ATOM}}}entry")]
    elif root.tag == "rss":
        items = [_rss_item(item) for item in root.findall("./channel/item")]
    else:
        raise FeedError("来源没有返回可解析的 RSS 或 Atom")
    return [item for item in items if item.title][:limit]


def _atom_entry(entry: ET.Element) -> RawItem:
    title = clip(_local_text(entry, "title"), 300) or ""
    summary = clip(plain_text(_local_text(entry, "summary") or ""))
    entry_id = _local_text(entry, "id")
    link = _atom_link(entry)
    authors = [name for author in entry.findall(f"{{{ATOM}}}author") if (name := _local_text(author, "name"))]
    category = entry.find(f"{{{ARXIV}}}primary_category")
    direction = category.attrib.get("term") if category is not None else None
    published = parse_timestamp(_local_text(entry, "published") or _local_text(entry, "updated"))
    paper_id = arxiv_id_from(entry_id) or arxiv_id_from(link)
    return RawItem(
        external_id=paper_id or entry_id or link or title,
        title=title,
        summary=summary,
        canonical_url=link or entry_id or None,
        published_at=published,
        arxiv_id=paper_id,
        authors=clip(", ".join(authors), 500),
        direction=direction,
    )


def _rss_item(item: ET.Element) -> RawItem:
    title = clip(item.findtext("title"), 300) or ""
    link = (item.findtext("link") or "").strip() or None
    guid = (item.findtext("guid") or "").strip() or None
    summary = clip(plain_text(item.findtext("description") or ""))
    published = parse_timestamp(item.findtext("pubDate"))
    paper_id = arxiv_id_from(guid) or arxiv_id_from(link) or arxiv_id_from(title)
    creator = item.findtext("{http://purl.org/dc/elements/1.1/}creator")
    return RawItem(
        external_id=paper_id or guid or link or title,
        title=title,
        summary=summary,
        canonical_url=link,
        published_at=published,
        arxiv_id=paper_id,
        authors=clip(creator, 500),
    )


def _local_text(node: ET.Element, name: str) -> str:
    child = node.find(f"{{{ATOM}}}{name}")
    if child is None or child.text is None:
        return ""
    return " ".join(child.text.split())


def _atom_link(entry: ET.Element) -> str | None:
    alternate = None
    for link in entry.findall(f"{{{ATOM}}}link"):
        href = link.attrib.get("href")
        if not href:
            continue
        if link.attrib.get("rel", "alternate") == "alternate" and link.attrib.get("type") != "application/pdf":
            return href
        alternate = alternate or href
    return alternate


class _Links(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.links: list[tuple[str, str]] = []
        self._href: str | None = None
        self._parts: list[str] = []
        self._skip = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in {"script", "style"}:
            self._skip += 1
        if tag == "a" and self._skip == 0:
            self._href = dict(attrs).get("href")
            self._parts = []

    def handle_endtag(self, tag: str) -> None:
        if tag in {"script", "style"} and self._skip:
            self._skip -= 1
        if tag == "a" and self._href is not None:
            text = " ".join("".join(self._parts).split())
            self.links.append((text, self._href))
            self._href = None

    def handle_data(self, data: str) -> None:
        if self._skip == 0 and self._href is not None:
            self._parts.append(data)


def parse_html_listing(payload: str, page_url: str, limit: int = 20) -> list[RawItem]:
    page = urlparse(page_url)
    parser = _Links()
    parser.feed(payload)
    parser.close()
    found: list[RawItem] = []
    seen: set[str] = set()
    for text, href in parser.links:
        if len(text) < 8 or href.startswith(("#", "javascript:", "mailto:")):
            continue
        absolute = urljoin(page_url, href)
        target = urlparse(absolute)
        if target.scheme not in {"http", "https"} or target.netloc != page.netloc:
            continue
        absolute = absolute.split("#", 1)[0]
        if absolute in seen:
            continue
        seen.add(absolute)
        deadline, start = explicit_dates(text)
        found.append(
            RawItem(
                external_id=absolute,
                title=text[:300],
                summary=None,
                canonical_url=absolute,
                published_at=None,
                registration_deadline=deadline,
                event_start=start,
            )
        )
        if len(found) >= limit:
            break
    return found
