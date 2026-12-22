from __future__ import annotations

import html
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
    event_end: datetime | None = None
    organizer: str | None = None
    location: str | None = None
    detail_read: bool = False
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


class _FeedHref(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.href: str | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag != "link" or self.href:
            return
        data = {key.lower(): value or "" for key, value in attrs}
        rel = data.get("rel", "").lower().split()
        kind = data.get("type", "").lower()
        if "alternate" in rel and ("rss" in kind or "atom" in kind):
            self.href = data.get("href") or None


def discover_feed_url(payload: str, page_url: str) -> str | None:
    parser = _FeedHref()
    parser.feed(payload)
    parser.close()
    if not parser.href:
        return None
    absolute = urljoin(page_url, parser.href).split("#", 1)[0]
    target = urlparse(absolute)
    if target.scheme not in {"http", "https"} or not target.netloc:
        return None
    if absolute.rstrip("/") == page_url.rstrip("/"):
        return None
    return absolute


_SITE_NAV = {
    "首页",
    "主页",
    "登录",
    "注册",
    "关于",
    "关于我们",
    "联系我们",
    "联系",
    "隐私政策",
    "使用条款",
    "网站地图",
    "更多",
    "下一页",
    "上一页",
    "home",
    "login",
    "sign in",
    "english",
}
_SKIP_SUFFIX = (".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg", ".ico", ".css", ".js", ".zip")


def parse_site_page(payload: str, page_url: str, limit: int = 20) -> list[RawItem]:
    page = urlparse(page_url)
    parser = _Links()
    parser.feed(payload)
    parser.close()
    found: list[RawItem] = []
    seen: set[str] = set()
    for text, href in parser.links:
        title = " ".join(text.split())
        if len(title) < 4 or len(title) > 80 or title.casefold() in _SITE_NAV:
            continue
        if href.startswith(("#", "javascript:", "mailto:")):
            continue
        absolute = urljoin(page_url, href).split("#", 1)[0]
        target = urlparse(absolute)
        if target.scheme not in {"http", "https"} or target.netloc != page.netloc:
            continue
        path = target.path.rstrip("/").lower()
        if not path or path.endswith(_SKIP_SUFFIX):
            continue
        if absolute in seen:
            continue
        seen.add(absolute)
        found.append(
            RawItem(
                external_id=absolute,
                title=title[:300],
                summary=None,
                canonical_url=absolute,
                published_at=None,
            )
        )
        if len(found) >= limit:
            break
    return found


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


def _clean_listing_title(value: str) -> str:
    text = html.unescape(value)
    text = "".join(ch for ch in text if not "\ue000" <= ch <= "\uf8ff")
    return " ".join(text.split())


class _JobTitles(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.found: list[tuple[str, str]] = []
        self._href: str | None = None
        self._attr_title = ""
        self._chunks: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag != "a" or self._href is not None:
            return
        data = {key: value or "" for key, value in attrs}
        classes = data.get("class", "").split()
        href = data.get("href", "")
        if "title" not in classes and "/intern/" not in href:
            return
        self._href = href
        self._attr_title = data.get("title") or ""
        self._chunks = []

    def handle_data(self, data: str) -> None:
        if self._href is not None:
            self._chunks.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag != "a" or self._href is None:
            return
        title = _clean_listing_title(self._attr_title or "".join(self._chunks))
        href = self._href
        self._href = None
        self._chunks = []
        if len(title) < 4 or not href:
            return
        self.found.append((title, href))


def listing_titles_need_recovery(payload: str) -> bool:
    for match in re.finditer(r'title="([^"]+)"', payload):
        text = match.group(1)
        for _ in range(2):
            decoded = html.unescape(text)
            if decoded == text:
                break
            text = decoded
        for index, char in enumerate(text):
            if "\ue000" <= char <= "\uf8ff" and any("\u4e00" <= later <= "\u9fff" for later in text[index + 1 :]):
                return True
    return False


def job_title_from_detail(payload: str) -> str:
    match = re.search(r'class="new_job_name"[^>]*>\s*(?:<span[^>]*>)?([^<]+)', payload)
    if match:
        title = _clean_listing_title(match.group(1))
        if title:
            return title[:300]
    title_match = re.search(r"<title>([^<]+)</title>", payload, re.IGNORECASE)
    if not title_match:
        return ""
    title = _clean_listing_title(title_match.group(1))
    for suffix in ("实习招聘", "实习生招聘", "-实习僧"):
        if suffix in title:
            title = title.split(suffix, 1)[0]
    return title.strip(" -")[:300]


def parse_internship_listing(payload: str, page_url: str, limit: int = 15) -> list[RawItem]:
    parser = _JobTitles()
    parser.feed(payload)
    parser.close()
    found: list[RawItem] = []
    seen: set[str] = set()
    for title, href in parser.found:
        absolute = urljoin(page_url, href).split("?", 1)[0]
        target = urlparse(absolute)
        page = urlparse(page_url)
        if target.scheme not in {"http", "https"} or target.netloc != page.netloc:
            continue
        if absolute in seen:
            continue
        seen.add(absolute)
        found.append(
            RawItem(
                external_id=absolute,
                title=title[:300],
                summary=None,
                canonical_url=absolute,
                published_at=None,
            )
        )
        if len(found) >= limit:
            break
    return found


def internship_listing_unreadable(payload: str, items: list[RawItem]) -> bool:
    return not items and "/intern/" in payload


PDF_HREF = re.compile(r"""href=["']([^"']+?\.pdf)(?:\?[^"']*)?["']""", re.IGNORECASE)


def article_pdf_links(payload: str, title: str, page_url: str, limit: int = 2) -> list[str]:
    needle = title.strip()[:16]
    start = payload.find(needle) if needle else -1
    if start < 0:
        return []
    chunk = payload[start:]
    stop_at = len(chunk)
    for word in ("前一篇", "相关文章", "竞赛主办单位", "@1992"):
        index = chunk.find(word)
        if index > 0:
            stop_at = min(stop_at, index)
    page = urlparse(page_url)
    found: list[str] = []
    seen: set[str] = set()
    for match in PDF_HREF.finditer(chunk[:stop_at]):
        absolute = urljoin(page_url, html.unescape(match.group(1))).split("?", 1)[0]
        target = urlparse(absolute)
        if target.scheme not in {"http", "https"} or target.netloc != page.netloc:
            continue
        if absolute in seen:
            continue
        seen.add(absolute)
        found.append(absolute)
        if len(found) >= limit:
            break
    return found


ARTICLE_STOP = ("前一篇", "相关文章", "竞赛主办单位", "@1992")
MEETING_RANGE = re.compile(
    r"(20\d{2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*[-–~到至]\s*(\d{1,2})\s*日"
)
PUBLISHED_STAMP = re.compile(r"(20\d{2})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})")


class _Lines(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.parts: list[str] = []
        self.skip = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in {"script", "style"}:
            self.skip += 1
        if tag in {"p", "div", "br", "li", "h1", "h2", "tr"}:
            self.parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag in {"script", "style"} and self.skip:
            self.skip -= 1
        if tag in {"p", "div", "li", "h1", "h2", "tr"}:
            self.parts.append("\n")

    def handle_data(self, data: str) -> None:
        if self.skip == 0:
            self.parts.append(data)


def page_lines(payload: str) -> list[str]:
    parser = _Lines()
    parser.feed(payload)
    parser.close()
    return [line.strip() for line in "".join(parser.parts).splitlines() if line.strip()]


def article_body(payload: str, title: str) -> str:
    lines = page_lines(payload)
    needle = title.strip()[:16]
    start = None
    if needle:
        for index, line in enumerate(lines):
            if needle in line:
                start = index
                break
    if start is None:
        return ""
    body: list[str] = []
    for line in lines[start:]:
        if any(line.startswith(word) for word in ARTICLE_STOP):
            break
        body.append(line)
    return "\n".join(body)


def _labeled(text: str, label: str) -> str | None:
    match = re.search(rf"{re.escape(label)}(?!方)[：:]\s*([^\n]{{2,80}})", text)
    if match is None:
        return None
    value = " ".join(match.group(1).split())
    value = re.split(r"[。；;]", value, maxsplit=1)[0].strip(" ：:，,")
    if len(value) < 2:
        return None
    return value[:80]


def _meeting_span(text: str) -> tuple[datetime | None, datetime | None]:
    for match in MEETING_RANGE.finditer(text):
        window = text[max(0, match.start() - 16) : match.end() + 8]
        if not any(word in window for word in ("会议", "举行", "将于")):
            continue
        year, month = int(match.group(1)), int(match.group(2))
        start = _safe_date(year, month, int(match.group(3)))
        if start is None:
            continue
        end = _safe_date(year, month, int(match.group(4)))
        if end is not None and end < start:
            end = None
        return start, end
    return None, None


def _lead(text: str) -> str | None:
    kept: list[str] = []
    skipped_title = False
    for line in text.splitlines():
        if not line or line.startswith("作者") or PUBLISHED_STAMP.fullmatch(line):
            continue
        if not skipped_title and "。" not in line and len(line) <= 40:
            skipped_title = True
            continue
        skipped_title = True
        kept.append(line)
    sentences = [part.strip() for part in re.findall(r"[^。]+。", " ".join(kept))]
    picked: list[str] = []
    for sentence in sentences:
        if re.match(r"^[一二三四五六七八九十]、", sentence) or sentence.startswith("主办"):
            break
        if len(re.findall(r"[\u4e00-\u9fff]", sentence)) < 12:
            continue
        picked.append(sentence)
        if sum(len(item) for item in picked) >= 70:
            break
    if picked:
        return "".join(picked)
    leftover = " ".join(kept)
    if len(re.findall(r"[\u4e00-\u9fff]", leftover)) < 12:
        return None
    return leftover[:400]


def _published_stamp(text: str) -> datetime | None:
    match = PUBLISHED_STAMP.search(text)
    if match is None:
        return None
    found = _safe_date(int(match.group(1)), int(match.group(2)), int(match.group(3)))
    if found is None:
        return None
    try:
        return found.replace(hour=int(match.group(4)), minute=int(match.group(5)))
    except ValueError:
        return found


def contest_details(text: str) -> dict[str, datetime | str | None]:
    location = _labeled(text, "报到地点") or _labeled(text, "会议地点") or _labeled(text, "地点")
    if location is None:
        found = re.search(r"在([\u4e00-\u9fff]{2,16}市[\u4e00-\u9fff]{0,12})举行", text)
        location = found.group(1) if found else None
    start, end = _meeting_span(text)
    deadline, labeled_start = explicit_dates(text)
    return {
        "organizer": _labeled(text, "主办"),
        "location": location,
        "registration_deadline": deadline,
        "event_start": start or labeled_start,
        "event_end": end,
        "summary": clip(_lead(text), 400),
        "published_at": _published_stamp(text),
    }
