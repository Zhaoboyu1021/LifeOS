from pathlib import Path
from urllib.parse import unquote

import pymupdf
from fastapi.testclient import TestClient

import httpx

from app.adapters.feed import article_pdf_links, explicit_dates, parse_internship_listing
from app.adapters.http_source import FetchError, http_get
from tests.conftest import auth_headers

FIXTURES = Path(__file__).parent / "fixtures"
REAL_CONTEST = "2026高教社杯全国大学生数学建模竞赛获奖名单"
REAL_PAPERS = {"2612.11716", "2612.11717"}


def _fixture(name: str) -> str:
    return (FIXTURES / name).read_text(encoding="utf-8")


def _source(client: TestClient, **extra: object) -> dict:
    payload = {
        "name": "测试来源",
        "source_type": "arxiv",
        "endpoint": "https://export.arxiv.org/api/query",
        "config": {"search_query": "cat:cs.AI", "max_results": 2},
        "credibility": "high",
        "category": "research",
        "fetch_interval_minutes": 360,
    }
    payload.update(extra)
    response = client.post("/api/v1/sources", headers=auth_headers(), json=payload)
    assert response.status_code == 200, response.text
    return response.json()


def test_explicit_deadline_requires_the_words_next_to_a_full_date() -> None:
    deadline, start = explicit_dates("报名截止：2026年3月1日")
    assert deadline is not None
    assert (deadline.year, deadline.month, deadline.day) == (2026, 3, 1)
    assert start is None
    assert explicit_dates(REAL_CONTEST) == (None, None)


def test_arxiv_fixture_is_not_imported_twice(client: TestClient, monkeypatch) -> None:
    body = _fixture("arxiv-api.xml")
    monkeypatch.setattr("app.information.http_get", lambda url: body)
    source = _source(client)
    first = client.post(f"/api/v1/sources/{source['id']}/fetch", headers=auth_headers())
    second = client.post(f"/api/v1/sources/{source['id']}/fetch", headers=auth_headers())
    assert first.status_code == 200, first.text
    assert second.status_code == 200, second.text
    assert first.json()["inserted"] == 2
    assert second.json()["inserted"] == 0
    assert second.json()["updated"] == 2
    papers = client.get("/api/v1/papers", headers=auth_headers()).json()["items"]
    assert {item["arxiv_id"] for item in papers} == REAL_PAPERS
    assert all(item["chinese_summary"] is None for item in papers)
    assert all(item["published_at"] for item in papers)
    assert all(item["feedback"] is None for item in papers)


def test_paper_list_returns_favorite_and_clears_it(client: TestClient, monkeypatch) -> None:
    monkeypatch.setattr("app.information.http_get", lambda url: _fixture("arxiv-api.xml"))
    source = _source(client)
    fetched = client.post(f"/api/v1/sources/{source['id']}/fetch", headers=auth_headers())
    assert fetched.status_code == 200, fetched.text
    papers = client.get("/api/v1/papers", headers=auth_headers()).json()["items"]
    target = next(item for item in papers if item["arxiv_id"] == "2612.11716")
    saved = client.post(
        f"/api/v1/information/{target['information_item_id']}/feedback",
        headers=auth_headers(),
        json={"action": "favorite"},
    )
    assert saved.status_code == 200, saved.text
    listed = client.get("/api/v1/papers", headers=auth_headers()).json()["items"]
    favorited = next(item for item in listed if item["arxiv_id"] == "2612.11716")
    other = next(item for item in listed if item["arxiv_id"] == "2612.11717")
    assert favorited["feedback"] == "favorite"
    assert other["feedback"] is None
    cleared = client.post(
        f"/api/v1/information/{target['information_item_id']}/feedback",
        headers=auth_headers(),
        json={"action": "clear"},
    )
    assert cleared.status_code == 200, cleared.text
    remaining = client.get("/api/v1/papers", headers=auth_headers()).json()["items"]
    assert next(item for item in remaining if item["arxiv_id"] == "2612.11716")["feedback"] is None


def test_rss_fixture_keeps_the_real_title(client: TestClient, monkeypatch) -> None:
    monkeypatch.setattr("app.information.http_get", lambda url: _fixture("arxiv-rss.xml"))
    source = _source(
        client,
        name="arXiv RSS",
        source_type="rss",
        endpoint="https://rss.arxiv.org/rss/cs.AI",
        category="research",
    )
    fetched = client.post(f"/api/v1/sources/{source['id']}/fetch", headers=auth_headers())
    assert fetched.status_code == 200, fetched.text
    titles = [item["title"] for item in fetched.json()["items"]]
    assert titles == ["TraceGate: Cross-Runtime Trace Normalization and Layered Quality Gates for Local Agents"]
    assert fetched.json()["items"][0]["time_status"] == "confirmed"


def test_contest_notice_fills_only_stated_fields(client: TestClient, monkeypatch) -> None:
    pages = {
        "notice.html": _fixture("contest-notice.html"),
        "problems.html": _fixture("contest-problems.html"),
    }

    def getter(url: str) -> str:
        for name, body in pages.items():
            if url.endswith(name):
                return body
        return _fixture("contest-index.html")

    monkeypatch.setattr("app.information.http_get", getter)
    source = _source(
        client,
        name="示例竞赛",
        source_type="web",
        endpoint="https://contest.example.edu/",
        credibility="high",
        category="competition",
    )
    fetched = client.post(f"/api/v1/sources/{source['id']}/fetch", headers=auth_headers())
    assert fetched.status_code == 200, fetched.text
    contests = client.get("/api/v1/competitions", headers=auth_headers()).json()["items"]
    meeting = next(item for item in contests if item["name"] == "2026年赛题讲评与经验交流会通知")
    assert meeting["organizer"] == "中国工业与应用数学学会"
    assert meeting["location"] == "青岛香格里拉大酒店一楼大堂"
    assert meeting["registration_deadline"] is None
    assert "registration_deadline" in meeting["field_status"]
    assert "organizer" not in meeting["field_status"]
    assert "location" not in meeting["field_status"]
    assert meeting["event_start"][:10] == "2026-11-20"
    assert meeting["event_end"][:10] == "2026-11-22"
    assert "青岛市" in meeting["summary"]
    assert "页脚单位" not in (meeting["summary"] or "")
    problems = next(item for item in contests if item["name"] == "2026年竞赛赛题发布")
    assert problems["organizer"] is None
    assert problems["event_start"] is None
    assert problems["registration_deadline"] is None
    assert "赛题" in problems["summary"]
    assert "页脚单位" not in problems["summary"]
    blocked = client.post(
        f"/api/v1/competitions/{meeting['id']}/calendar-candidate",
        headers=auth_headers(),
        json={"field": "registration_deadline"},
    )
    assert blocked.status_code == 422
    added = client.post(
        f"/api/v1/competitions/{meeting['id']}/calendar-candidate",
        headers=auth_headers(),
        json={"field": "event_start"},
    )
    assert added.status_code == 200, added.text


def test_contest_homepage_does_not_invent_a_deadline(client: TestClient, monkeypatch) -> None:
    monkeypatch.setattr("app.information.http_get", lambda url: _fixture("mcm-home.html"))
    source = _source(
        client,
        name="全国大学生数学建模竞赛",
        source_type="web",
        endpoint="https://www.mcm.edu.cn/",
        credibility="high",
        category="competition",
    )
    client.post(f"/api/v1/sources/{source['id']}/fetch", headers=auth_headers())
    contests = client.get("/api/v1/competitions", headers=auth_headers()).json()["items"]
    names = [item["name"] for item in contests]
    assert REAL_CONTEST in names
    target = next(item for item in contests if item["name"] == REAL_CONTEST)
    assert target["registration_deadline"] is None
    assert target["event_start"] is None
    assert "registration_deadline" in target["field_status"]
    assert target["official_url"].startswith("https://www.mcm.edu.cn/")
    blocked = client.post(
        f"/api/v1/competitions/{target['id']}/calendar-candidate",
        headers=auth_headers(),
        json={"field": "registration_deadline"},
    )
    assert blocked.status_code == 422
    events = client.get(
        "/api/v1/events",
        headers=auth_headers(),
        params={"start": "2020-01-01T00:00:00Z", "end": "2030-01-01T00:00:00Z"},
    )
    assert events.json()["items"] == []


def test_public_fetch_retries_once_after_a_timeout(monkeypatch) -> None:
    calls = {"count": 0}

    class Response:
        content = b"ok"
        text = "ok"
        url = "https://example.com/feed"

        def raise_for_status(self) -> None:
            return None

    class Client:
        def __init__(self, *_args: object, **kwargs: object) -> None:
            assert kwargs.get("trust_env") is False

        def __enter__(self) -> "Client":
            return self

        def __exit__(self, *_args: object) -> bool:
            return False

        def get(self, _url: str, headers: dict[str, str]) -> Response:
            calls["count"] += 1
            assert "LifeOS" in headers["User-Agent"]
            if calls["count"] == 1:
                raise httpx.ConnectTimeout("timed out")
            return Response()

    monkeypatch.setattr("app.adapters.http_source.httpx.Client", Client)
    assert http_get("https://example.com/feed") == "ok"
    assert calls["count"] == 2


def test_failed_refresh_keeps_existing_items(client: TestClient, monkeypatch) -> None:
    pages = iter([_fixture("arxiv-api.xml")])

    def getter(url: str) -> str:
        try:
            return next(pages)
        except StopIteration as exc:
            raise FetchError("来源暂时连不上，已保留原来的条目") from exc

    monkeypatch.setattr("app.information.http_get", getter)
    source = _source(client)
    first = client.post(f"/api/v1/sources/{source['id']}/fetch", headers=auth_headers())
    assert first.json()["inserted"] == 2
    second = client.post(f"/api/v1/sources/{source['id']}/fetch", headers=auth_headers())
    assert second.status_code == 200
    assert second.json()["status"] == "error"
    assert second.json()["inserted"] == 0
    assert len(second.json()["items"]) == 2
    listed = client.get("/api/v1/information", headers=auth_headers())
    assert len(listed.json()["items"]) == 2
    sources = client.get("/api/v1/sources", headers=auth_headers()).json()["items"]
    assert sources[0]["last_error"]


def test_profile_tag_keeps_related_items_and_search_still_finds_others(client: TestClient, monkeypatch) -> None:
    def getter(url: str) -> str:
        if "mcm" in url:
            return _fixture("mcm-home.html")
        return _fixture("arxiv-api.xml")

    monkeypatch.setattr("app.information.http_get", getter)
    papers = _source(client, name="arXiv")
    contests = _source(
        client,
        name="全国大学生数学建模竞赛",
        source_type="web",
        endpoint="https://www.mcm.edu.cn/",
        category="competition",
    )
    client.post(f"/api/v1/sources/{papers['id']}/fetch", headers=auth_headers())
    client.post(f"/api/v1/sources/{contests['id']}/fetch", headers=auth_headers())
    client.post("/api/v1/profile/identity", headers=auth_headers(), json={"identity_type": "student"})
    saved = client.post(
        "/api/v1/interests",
        headers=auth_headers(),
        json={"kind": "custom", "value": "科研前沿", "origin": "explicit"},
    )
    assert saved.status_code == 200, saved.text
    titles = [item["title"] for item in client.get("/api/v1/information", headers=auth_headers()).json()["items"]]
    assert titles
    assert all("数学建模" not in title for title in titles)
    searched = client.get("/api/v1/information", headers=auth_headers(), params={"q": "数学建模"}).json()["items"]
    assert searched
    assert all("数学建模" in item["title"] for item in searched)


def test_favorited_item_stays_when_interests_hide_unmatched(client: TestClient, monkeypatch) -> None:
    def getter(url: str) -> str:
        if "mcm" in url:
            return _fixture("mcm-home.html")
        return _fixture("arxiv-api.xml")

    monkeypatch.setattr("app.information.http_get", getter)
    papers = _source(client, name="arXiv")
    contests = _source(
        client,
        name="全国大学生数学建模竞赛",
        source_type="web",
        endpoint="https://www.mcm.edu.cn/",
        category="competition",
    )
    client.post(f"/api/v1/sources/{papers['id']}/fetch", headers=auth_headers())
    client.post(f"/api/v1/sources/{contests['id']}/fetch", headers=auth_headers())
    client.post("/api/v1/profile/identity", headers=auth_headers(), json={"identity_type": "student"})
    saved = client.post(
        "/api/v1/interests",
        headers=auth_headers(),
        json={"kind": "custom", "value": "科研前沿", "origin": "explicit"},
    )
    assert saved.status_code == 200, saved.text
    hidden = client.get("/api/v1/information", headers=auth_headers(), params={"q": "数学建模"}).json()["items"]
    assert hidden
    marked = client.post(
        f"/api/v1/information/{hidden[0]['id']}/feedback",
        headers=auth_headers(),
        json={"action": "favorite"},
    )
    assert marked.status_code == 200, marked.text
    titles = [item["title"] for item in client.get("/api/v1/information", headers=auth_headers()).json()["items"]]
    assert hidden[0]["title"] in titles
    cleared = client.post(
        f"/api/v1/information/{hidden[0]['id']}/feedback",
        headers=auth_headers(),
        json={"action": "clear"},
    )
    assert cleared.status_code == 200, cleared.text
    remaining = [item["title"] for item in client.get("/api/v1/information", headers=auth_headers()).json()["items"]]
    assert hidden[0]["title"] not in remaining


def test_interest_changes_rank_without_changing_the_records(client: TestClient, monkeypatch) -> None:
    def getter(url: str) -> str:
        if "mcm" in url:
            return _fixture("mcm-home.html")
        return _fixture("arxiv-api.xml")

    monkeypatch.setattr("app.information.http_get", getter)
    papers = _source(client, name="arXiv")
    contests = _source(
        client,
        name="全国大学生数学建模竞赛",
        source_type="web",
        endpoint="https://www.mcm.edu.cn/",
        category="competition",
    )
    client.post(f"/api/v1/sources/{papers['id']}/fetch", headers=auth_headers())
    client.post(f"/api/v1/sources/{contests['id']}/fetch", headers=auth_headers())
    client.post("/api/v1/profile/identity", headers=auth_headers(), json={"identity_type": "student"})
    saved = client.put(
        "/api/v1/profile",
        headers=auth_headers(),
        json={"interests": [{"kind": "competition", "value": "数学建模", "origin": "explicit"}]},
    )
    assert saved.status_code == 200, saved.text
    first = client.get("/api/v1/information", headers=auth_headers()).json()["items"]
    second = client.get("/api/v1/information", headers=auth_headers()).json()["items"]
    assert [item["id"] for item in first] == [item["id"] for item in second]
    assert "数学建模" in first[0]["title"]
    assert "兴趣" in first[0]["recommendation_reason"]
    hidden = client.post(
        f"/api/v1/information/{first[0]['id']}/feedback",
        headers=auth_headers(),
        json={"action": "not_interested"},
    )
    assert hidden.status_code == 200
    remaining = client.get("/api/v1/information", headers=auth_headers()).json()["items"]
    assert first[0]["id"] not in {item["id"] for item in remaining}


def test_searching_internship_uses_the_web_and_filters_major_and_role(client: TestClient, monkeypatch) -> None:
    original = _source(client)
    seen: list[str] = []

    def getter(url: str) -> str:
        seen.append(url)
        plain = unquote(url)
        if "量子" in plain:
            return _fixture("intern-empty.html")
        if "产品" in plain:
            return _fixture("intern-product.html")
        return _fixture("intern-algorithm.html")

    monkeypatch.setattr("app.information.http_get", getter)
    response = client.post(
        "/api/v1/information/search",
        headers=auth_headers(),
        json={"q": "实习", "major": "计算机", "role": "算法"},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["category"] == "internship"
    assert body["note"] == "标题里没有这个专业或岗位的，没有留下。"
    assert body["inserted"] == 2
    assert seen and seen[0].startswith("https://www.shixiseng.com/interns?")
    plain = unquote(seen[0])
    assert "计算机" in plain and "算法" in plain
    listed = client.get(
        "/api/v1/information",
        headers=auth_headers(),
        params={"q": "实习", "category": "internship"},
    )
    assert listed.status_code == 200, listed.text
    assert {item["title"] for item in listed.json()["items"]} == {"算法实习", "计算机算法实习"}
    narrowed = client.post(
        "/api/v1/information/search",
        headers=auth_headers(),
        json={"q": "实习", "major": "", "role": "产品"},
    )
    assert narrowed.status_code == 200, narrowed.text
    titles = [
        item["title"]
        for item in client.get(
            "/api/v1/information",
            headers=auth_headers(),
            params={"category": "internship"},
        ).json()["items"]
    ]
    assert titles == ["产品实习"]
    missed = client.post(
        "/api/v1/information/search",
        headers=auth_headers(),
        json={"q": "实习", "major": "量子", "role": "计算物理"},
    )
    assert missed.status_code == 200, missed.text
    assert missed.json()["note"] == "这个专业和岗位暂时没有公开的实习岗位。"
    assert missed.json()["items"] == []
    sources = client.get("/api/v1/sources", headers=auth_headers()).json()["items"]
    kept = next(item for item in sources if item["id"] == original["id"])
    assert kept["config"]["search_query"] == "cat:cs.AI"
    assert kept["source_type"] == "arxiv"
    job = next(item for item in sources if item["name"] == "搜索：实习招聘")
    assert job["source_type"] == "web"
    assert job["endpoint"].startswith("https://www.shixiseng.com/interns?")
    assert job["category"] == "internship"


def test_search_uses_the_web_unless_the_query_mentions_research(client: TestClient, monkeypatch) -> None:
    seen: list[str] = []

    def getter(url: str) -> str:
        seen.append(url)
        if "arxiv.org" in url:
            return _fixture("arxiv-api.xml")
        return (
            "<?xml version=\"1.0\" encoding=\"utf-8\"?>"
            "<rss version=\"2.0\"><channel><item>"
            "<title>2026数学建模竞赛通知</title>"
            "<link>https://example.com/mcm</link>"
            "<description>公开网页上的竞赛通知。</description>"
            "</item></channel></rss>"
        )

    monkeypatch.setattr("app.information.http_get", getter)
    original = _source(client)
    _source(
        client,
        name="搜索：竞赛",
        category="custom",
        config={"search_query": "all:竞赛", "term": "竞赛", "max_results": 10},
    )
    contest = client.post("/api/v1/information/search", headers=auth_headers(), json={"q": "竞赛"})
    assert contest.status_code == 200, contest.text
    assert contest.json()["category"] == "competition"
    assert {item["title"] for item in contest.json()["items"]} == {"2026数学建模竞赛通知"}
    assert seen and all("arxiv.org" not in url for url in seen)
    assert "竞赛" in unquote(seen[0])
    assert seen[0].startswith("https://cn.bing.com/search?")
    modeling = client.post(
        "/api/v1/information/search",
        headers=auth_headers(),
        json={"q": "美国大学生数学建模比赛"},
    )
    assert modeling.status_code == 200, modeling.text
    assert modeling.json()["category"] == "competition"
    assert any("美国大学生数学建模比赛" in unquote(url) and url.startswith("https://cn.bing.com/search?") for url in seen)
    sources = client.get("/api/v1/sources", headers=auth_headers()).json()["items"]
    kept = next(item for item in sources if item["id"] == original["id"])
    assert kept["source_type"] == "arxiv"
    assert kept["config"]["search_query"] == "cat:cs.AI"
    web = next(item for item in sources if item["name"] == "搜索：竞赛")
    assert web["source_type"] == "rss"
    assert web["endpoint"] == "https://cn.bing.com/search"
    assert web["category"] == "competition"
    seen.clear()
    research = client.post("/api/v1/information/search", headers=auth_headers(), json={"q": "科研前沿"})
    assert research.status_code == 200, research.text
    assert research.json()["category"] == "research"
    assert any("export.arxiv.org/api/query" in url for url in seen)
    papers = client.get("/api/v1/papers", headers=auth_headers()).json()["items"]
    assert {item["arxiv_id"] for item in papers} == REAL_PAPERS
    paper_source = next(
        item for item in client.get("/api/v1/sources", headers=auth_headers()).json()["items"] if item["name"] == "搜索：科研前沿"
    )
    assert paper_source["source_type"] == "arxiv"


def test_obfuscated_internship_titles_are_read_from_the_job_page(client: TestClient, monkeypatch) -> None:
    listing = (
        '<a class="title" href="https://www.shixiseng.com/intern/inn_cs" '
        'title="&#xe0d6算机软件实习生">&#xe0d6算机软件实习生</a>'
    )
    detail = '<div class="new_job_name"><span>计算机软件实习生</span></div>'

    def getter(url: str) -> str:
        if "/intern/inn_cs" in url:
            return detail
        return listing

    monkeypatch.setattr("app.information.http_get", getter)
    response = client.post(
        "/api/v1/information/search",
        headers=auth_headers(),
        json={"q": "实习", "major": "计算机", "role": ""},
    )
    assert response.status_code == 200, response.text
    titles = [item["title"] for item in response.json()["items"]]
    assert titles == ["计算机软件实习生"]
    assert response.json()["items"][0]["canonical_url"] == "https://www.shixiseng.com/intern/inn_cs"


def test_internship_link_text_is_a_job_title() -> None:
    items = parse_internship_listing(
        '<a href="https://www.shixiseng.com/intern/inn_algo">算法实习</a>',
        "https://www.shixiseng.com/interns?keyword=算法",
    )
    assert [item.title for item in items] == ["算法实习"]


def test_unreadable_internship_page_keeps_the_previous_jobs(client: TestClient, monkeypatch) -> None:
    def getter(url: str) -> str:
        plain = unquote(url)
        if "产品" in plain:
            return '<html><a href="https://www.shixiseng.com/intern/inn_hidden"></a></html>'
        return _fixture("intern-algorithm.html")

    monkeypatch.setattr("app.information.http_get", getter)
    first = client.post(
        "/api/v1/information/search",
        headers=auth_headers(),
        json={"q": "实习", "major": "计算机", "role": "算法"},
    )
    assert first.status_code == 200, first.text
    broken = client.post(
        "/api/v1/information/search",
        headers=auth_headers(),
        json={"q": "实习", "major": "计算机", "role": "产品"},
    )
    assert broken.status_code == 200, broken.text
    assert broken.json()["error"] == "这次没有从页面里读出岗位，已保留原来的条目"
    titles = [
        item["title"]
        for item in client.get("/api/v1/information", headers=auth_headers(), params={"category": "internship"}).json()["items"]
    ]
    assert set(titles) == {"算法实习", "计算机算法实习"}


def test_marked_jobs_stay_when_the_listing_changes(client: TestClient, monkeypatch) -> None:
    def getter(url: str) -> str:
        plain = unquote(url)
        if "量子" in plain:
            return _fixture("intern-empty.html")
        if "产品" in plain:
            return _fixture("intern-product.html")
        return _fixture("intern-algorithm.html")

    monkeypatch.setattr("app.information.http_get", getter)

    def search(role: str, major: str = "计算机") -> dict:
        response = client.post(
            "/api/v1/information/search",
            headers=auth_headers(),
            json={"q": "实习", "major": major, "role": role},
        )
        assert response.status_code == 200, response.text
        return response.json()

    def titles() -> set[str]:
        listed = client.get("/api/v1/information", headers=auth_headers(), params={"category": "internship"})
        assert listed.status_code == 200, listed.text
        return {item["title"] for item in listed.json()["items"]}

    def mark(title: str, action: str) -> None:
        listed = client.get("/api/v1/information", headers=auth_headers(), params={"category": "internship", "include_hidden": True})
        item_id = next(item["id"] for item in listed.json()["items"] if item["title"] == title)
        response = client.post(
            f"/api/v1/information/{item_id}/feedback",
            headers=auth_headers(),
            json={"action": action},
        )
        assert response.status_code == 200, response.text

    first = search("算法")
    assert {item["title"] for item in first["items"]} == {"算法实习", "计算机算法实习"}
    mark("算法实习", "favorite")
    mark("计算机算法实习", "not_interested")
    search("产品")
    mark("产品实习", "registered")
    assert titles() == {"算法实习", "产品实习"}
    emptied = search("量子", "计算物理")
    assert emptied["note"] == "公开页面里没有新的岗位。你标记过的还留着。"
    assert titles() == {"算法实习", "产品实习"}
    search("算法")
    assert titles() == {"算法实习", "产品实习"}
    mark("算法实习", "clear")
    search("产品")
    assert titles() == {"产品实习"}


def _notice_pdf(text: str) -> bytes:
    document = pymupdf.open()
    try:
        page = document.new_page()
        page.insert_text((72, 72), text, fontname="china-s", fontsize=12)
        return document.tobytes()
    finally:
        document.close()


def test_contest_pdf_fills_only_text_that_states_the_fields(client: TestClient, monkeypatch) -> None:
    notice = """
    <html><body>
    <h1>2026年赛题讲评会补充通知</h1>
    <p>具体安排见附件。</p>
    <p><a href="https://contest.example.edu/files/notice.pdf">通知全文</a></p>
    <p>前一篇: 其他通知</p>
    <p><a href="https://contest.example.edu/files/footer.pdf">页脚文件</a></p>
    <p>主办：页脚单位</p>
    </body></html>
    """
    fetched: list[str] = []

    def pages(url: str) -> str:
        if url.endswith("/"):
            return '<html><body><a href="/notice">2026年赛题讲评会补充通知</a></body></html>'
        return notice

    def pdfs(url: str) -> bytes:
        fetched.append(url)
        if url.endswith("footer.pdf"):
            return _notice_pdf("主办：页脚单位")
        return _notice_pdf("主办：中国工业与应用数学学会\n会议将于2026年11月20-22日在青岛市举行。\n报到地点：青岛香格里拉大酒店一楼大堂")

    monkeypatch.setattr("app.information.http_get", pages)
    monkeypatch.setattr("app.information.http_get_bytes", pdfs)
    source = _source(
        client,
        name="示例竞赛",
        source_type="web",
        endpoint="https://contest.example.edu/",
        credibility="high",
        category="competition",
    )
    fetched_response = client.post(f"/api/v1/sources/{source['id']}/fetch", headers=auth_headers())
    assert fetched_response.status_code == 200, fetched_response.text
    assert fetched == ["https://contest.example.edu/files/notice.pdf"]
    contest = client.get("/api/v1/competitions", headers=auth_headers()).json()["items"][0]
    assert contest["organizer"] == "中国工业与应用数学学会"
    assert contest["location"] == "青岛香格里拉大酒店一楼大堂"
    assert contest["event_start"][:10] == "2026-11-20"
    assert contest["event_end"][:10] == "2026-11-22"
    assert contest["registration_deadline"] is None
    assert "页脚单位" not in (contest["summary"] or "")
    assert "页脚单位" not in (contest["organizer"] or "")


def test_contest_pdf_without_a_year_does_not_set_a_deadline(client: TestClient, monkeypatch) -> None:
    notice = """
    <html><body>
    <h1>2026年注册时间说明</h1>
    <p>详见附件。</p>
    <p><a href="https://contest.example.edu/files/when.pdf">附件</a></p>
    </body></html>
    """

    def pages(url: str) -> str:
        if url.endswith("/"):
            return '<html><body><a href="/when">2026年注册时间说明</a></body></html>'
        return notice

    monkeypatch.setattr("app.information.http_get", pages)
    monkeypatch.setattr(
        "app.information.http_get_bytes",
        lambda url: _notice_pdf("11月17日停止注册。"),
    )
    source = _source(
        client,
        name="示例竞赛",
        source_type="web",
        endpoint="https://contest.example.edu/",
        credibility="high",
        category="competition",
    )
    client.post(f"/api/v1/sources/{source['id']}/fetch", headers=auth_headers())
    contest = client.get("/api/v1/competitions", headers=auth_headers()).json()["items"][0]
    assert contest["registration_deadline"] is None
    assert contest["event_start"] is None
    assert "registration_deadline" in contest["field_status"]


def test_footer_pdf_is_not_a_notice_attachment() -> None:
    html = """
    <h1>2026年赛题讲评会补充通知</h1>
    <p><a href="/files/notice.pdf">通知全文</a></p>
    <p>前一篇</p>
    <p><a href="/files/footer.pdf">页脚</a></p>
    """
    assert article_pdf_links(html, "2026年赛题讲评会补充通知", "https://contest.example.edu/notice") == [
        "https://contest.example.edu/files/notice.pdf"
    ]


def test_internship_search_drops_pages_that_are_not_jobs(client: TestClient, monkeypatch) -> None:
    monkeypatch.setattr("app.information.http_get", lambda url: _fixture("web-jobs.xml"))
    first = client.post("/api/v1/information/search", headers=auth_headers(), json={"q": "实习"})
    assert first.status_code == 200, first.text
    assert {item["title"] for item in first.json()["items"]} == {"计算机专业算法实习招聘", "产品实习招聘"}
    monkeypatch.setattr("app.information.http_get", lambda url: _fixture("web-not-jobs.xml"))
    second = client.post("/api/v1/information/search", headers=auth_headers(), json={"q": "实习", "major": "计算机"})
    assert second.status_code == 200, second.text
    assert second.json()["note"] == "这个专业和岗位暂时没有公开的实习岗位。"
    assert second.json()["items"] == []
    listed = client.get("/api/v1/information", headers=auth_headers(), params={"category": "internship"})
    assert listed.json()["items"] == []


def test_deleted_item_is_not_collected_again(client: TestClient, monkeypatch) -> None:
    monkeypatch.setattr("app.information.http_get", lambda url: _fixture("arxiv-api.xml"))
    source = _source(client)
    fetched = client.post(f"/api/v1/sources/{source['id']}/fetch", headers=auth_headers())
    assert fetched.status_code == 200, fetched.text
    papers = client.get("/api/v1/papers", headers=auth_headers()).json()["items"]
    target = next(item for item in papers if item["arxiv_id"] == "2612.11716")
    removed = client.delete(f"/api/v1/information/{target['information_item_id']}", headers=auth_headers())
    assert removed.status_code == 200, removed.text
    assert removed.json()["status"] == "deleted"
    again = client.post(f"/api/v1/sources/{source['id']}/fetch", headers=auth_headers())
    assert again.status_code == 200, again.text
    assert again.json()["inserted"] == 0
    remaining = client.get("/api/v1/papers", headers=auth_headers()).json()["items"]
    assert {item["arxiv_id"] for item in remaining} == {"2612.11717"}
    listed = client.get("/api/v1/information", headers=auth_headers()).json()["items"]
    assert target["information_item_id"] not in {item["id"] for item in listed}


def test_private_source_address_is_rejected(client: TestClient) -> None:
    for endpoint in (
        "http://127.0.0.1/secret",
        "http://10.1.2.3/secret",
        "http://192.168.1.9/secret",
        "http://169.254.1.1/secret",
        "http://[::1]/secret",
    ):
        response = client.post(
            "/api/v1/sources",
            headers=auth_headers(),
            json={
                "name": "内网",
                "source_type": "web",
                "endpoint": endpoint,
                "category": "custom",
            },
        )
        assert response.status_code == 422, endpoint
    assert client.get("/api/v1/sources", headers=auth_headers()).json()["items"] == []


def test_added_site_uses_its_feed_and_stays_visible(client: TestClient, monkeypatch) -> None:
    home = """<html><head>
<link rel="alternate" type="application/rss+xml" href="/feed.xml">
</head><body>
<a href="/about">关于我们</a>
<a href="/news/nav">这是页面上的导航不该被当成资讯</a>
</body></html>"""
    feed = """<?xml version="1.0"?><rss><channel>
<item><title>图书馆今晚闭馆</title><link>https://news.example.com/news/1</link><guid>news-1</guid></item>
</channel></rss>"""

    def getter(url: str) -> str:
        if url.endswith("/feed.xml"):
            return feed
        if "arxiv.org" in url:
            return _fixture("arxiv-api.xml")
        return home

    monkeypatch.setattr("app.information.http_get", getter)
    created = client.post(
        "/api/v1/sources/site",
        headers=auth_headers(),
        json={"url": "news.example.com", "name": "学校通知"},
    )
    assert created.status_code == 200, created.text
    assert created.json()["name"] == "学校通知"
    assert created.json()["endpoint"] == "https://news.example.com"
    assert created.json()["config"]["kind"] == "site"
    duplicate = client.post("/api/v1/sources/site", headers=auth_headers(), json={"url": "https://news.example.com"})
    assert duplicate.status_code == 409
    blocked = client.post("/api/v1/sources/site", headers=auth_headers(), json={"url": "http://127.0.0.1/news"})
    assert blocked.status_code == 422
    fetched = client.post(f"/api/v1/sources/{created.json()['id']}/fetch", headers=auth_headers())
    assert fetched.status_code == 200, fetched.text
    assert fetched.json()["status"] == "ok"
    assert [item["title"] for item in fetched.json()["items"]] == ["图书馆今晚闭馆"]
    papers = _source(client, name="arXiv")
    paper_fetch = client.post(f"/api/v1/sources/{papers['id']}/fetch", headers=auth_headers())
    assert paper_fetch.status_code == 200, paper_fetch.text
    client.post("/api/v1/profile/identity", headers=auth_headers(), json={"identity_type": "student"})
    tagged = client.post(
        "/api/v1/interests",
        headers=auth_headers(),
        json={"kind": "custom", "value": "科研前沿", "origin": "explicit"},
    )
    assert tagged.status_code == 200, tagged.text
    titles = [item["title"] for item in client.get("/api/v1/information", headers=auth_headers()).json()["items"]]
    assert "图书馆今晚闭馆" in titles


def test_site_without_a_feed_reads_article_links(client: TestClient, monkeypatch) -> None:
    page = """<html><body>
<a href="/">首页</a>
<a href="/logo.png">校徽图片下载</a>
<a href="/notice/12">选课系统今晚维护</a>
</body></html>"""
    monkeypatch.setattr("app.information.http_get", lambda url: page)
    created = client.post("/api/v1/sources/site", headers=auth_headers(), json={"url": "https://notice.example.com/"})
    assert created.status_code == 200, created.text
    assert created.json()["name"] == "notice.example.com"
    fetched = client.post(f"/api/v1/sources/{created.json()['id']}/fetch", headers=auth_headers())
    assert fetched.status_code == 200, fetched.text
    assert [item["title"] for item in fetched.json()["items"]] == ["选课系统今晚维护"]
