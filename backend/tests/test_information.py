from pathlib import Path

from fastapi.testclient import TestClient

from app.adapters.feed import explicit_dates
from app.adapters.http_source import FetchError
from tests.conftest import auth_headers

FIXTURES = Path(__file__).parent / "fixtures"
REAL_CONTEST = "2026高教社杯全国大学生数学建模竞赛获奖名单"
REAL_PAPERS = {"2612.11716", "2612.11717"}


def _fixture(name: str) -> str:
    return (FIXTURES / name).read_text()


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
