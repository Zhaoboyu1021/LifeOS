from __future__ import annotations

from datetime import datetime, timedelta, timezone
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.config import Settings
from app.models import Competition, InformationItem, utcnow
from tests.conftest import auth_headers
from tests.test_information import _fixture, _source


def _session(settings: Settings) -> Session:
    return Session(create_engine(settings.database_url))


def _insert_contest(
    settings: Settings,
    source_id: str,
    *,
    title: str,
    url: str | None,
    deadline: datetime | None,
    start: datetime | None = None,
) -> str:
    now = utcnow()
    item_id = str(uuid4())
    with _session(settings) as db:
        db.add(
            InformationItem(
                id=item_id,
                source_id=source_id,
                title=title,
                category="competition",
                external_id=item_id,
                canonical_url=url,
                content_hash=item_id,
                summary=title,
                recommendation_reason=None,
                published_at=now,
                fetched_at=now,
                updated_at=now,
                credibility="high",
                time_status="confirmed",
                read_at=None,
                feedback=None,
            )
        )
        db.add(
            Competition(
                id=str(uuid4()),
                information_item_id=item_id,
                name=title,
                organizer=None,
                contest_category=None,
                level=None,
                majors=None,
                eligibility=None,
                registration_start=None,
                registration_deadline=deadline,
                event_start=start,
                event_end=None,
                location=None,
                participation_mode=None,
                official_url=url,
                source_name="竞赛来源",
                source_url="https://contest.example/",
                summary=title,
                field_status=[] if deadline is not None else ["registration_deadline"],
                updated_at=now,
            )
        )
        db.commit()
    return item_id


def test_matching_item_ranks_ahead_and_keeps_a_stable_order(client: TestClient, monkeypatch) -> None:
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
    assert first[0]["score"] >= first[-1]["score"]
    assert first[0]["route"] in {"remind", "briefing", "display"}


def test_signed_in_notices_stay_visible_and_sort_by_score(client: TestClient) -> None:
    client.post("/api/v1/profile/identity", headers=auth_headers(), json={"identity_type": "student"})
    client.post(
        "/api/v1/interests",
        headers=auth_headers(),
        json={"kind": "domain", "value": "人工智能", "origin": "explicit"},
    )
    saved = client.post(
        "/api/v1/information/signed-pages",
        headers=auth_headers(),
        json={
            "page_url": "https://portal.example.com/notices",
            "page_title": "校内通知",
            "items": [
                {"title": "关于期末考试的通知", "url": "https://portal.example.com/exam"},
                {"title": "图书馆闭馆安排", "url": "https://portal.example.com/library"},
                {"title": "食堂窗口调整", "url": "https://portal.example.com/canteen"},
            ],
        },
    )
    assert saved.status_code == 200, saved.text
    items = client.get("/api/v1/information", headers=auth_headers()).json()["items"]
    titles = [item["title"] for item in items]
    assert "关于期末考试的通知" in titles
    assert "图书馆闭馆安排" in titles
    assert "食堂窗口调整" in titles
    scores = [item["score"] for item in items]
    assert scores == sorted(scores, reverse=True)
    exam = next(item for item in items if item["title"] == "关于期末考试的通知")
    canteen = next(item for item in items if item["title"] == "食堂窗口调整")
    assert exam["score"] >= canteen["score"]
    assert exam["canonical_url"] == "https://portal.example.com/exam"


def test_homepage_shows_at_most_five_information_items(client: TestClient) -> None:
    items = [{"title": f"通知 {index}", "url": f"https://portal.example.com/{index}"} for index in range(8)]
    saved = client.post(
        "/api/v1/information/signed-pages",
        headers=auth_headers(),
        json={"page_url": "https://portal.example.com/notices", "page_title": "校内通知", "items": items},
    )
    assert saved.status_code == 200, saved.text
    dashboard = client.get("/api/v1/dashboard/today", headers=auth_headers()).json()
    assert len(dashboard["new_information"]) <= 5
    assert dashboard["new_information"]


def test_confirmed_deadline_notifies_once_with_the_source_link(client: TestClient, settings: Settings) -> None:
    source = _source(
        client,
        name="竞赛来源",
        source_type="web",
        endpoint="https://contest.example/",
        category="competition",
    )
    url = "https://contest.example/notice"
    _insert_contest(
        settings,
        source["id"],
        title="报名即将截止的竞赛",
        url=url,
        deadline=datetime.now(timezone.utc) + timedelta(days=2),
    )
    first = client.post("/api/v1/jobs/scan_due/run", headers=auth_headers())
    assert first.status_code == 200, first.text
    notices = client.get("/api/v1/notifications", headers=auth_headers()).json()["items"]
    deadline_notices = [item for item in notices if item["kind"] == "deadline"]
    assert len(deadline_notices) == 1
    assert url in deadline_notices[0]["body"]
    assert "报名即将截止的竞赛" in deadline_notices[0]["body"]
    second = client.post("/api/v1/jobs/scan_due/run", headers=auth_headers())
    assert second.status_code == 200
    again = client.get("/api/v1/notifications", headers=auth_headers()).json()["items"]
    assert len([item for item in again if item["kind"] == "deadline"]) == 1
    listed = client.get("/api/v1/information", headers=auth_headers()).json()["items"]
    match = next(item for item in listed if item["title"] == "报名即将截止的竞赛")
    assert match["route"] == "remind"
    assert match["canonical_url"] == url
    assert match["deadline_status"] == "confirmed"


def test_unconfirmed_deadline_does_not_notify(client: TestClient, settings: Settings) -> None:
    source = _source(
        client,
        name="竞赛来源",
        source_type="web",
        endpoint="https://contest.example/",
        category="competition",
    )
    _insert_contest(
        settings,
        source["id"],
        title="截止时间还没确认的竞赛",
        url="https://contest.example/pending",
        deadline=None,
    )
    ran = client.post("/api/v1/jobs/scan_due/run", headers=auth_headers())
    assert ran.status_code == 200, ran.text
    notices = client.get("/api/v1/notifications", headers=auth_headers()).json()["items"]
    assert [item for item in notices if item["kind"] == "deadline"] == []
    listed = client.get("/api/v1/information", headers=auth_headers()).json()["items"]
    match = next(item for item in listed if item["title"] == "截止时间还没确认的竞赛")
    assert match["deadline_status"] == "unconfirmed"
    assert match["route"] != "remind"
    assert match["canonical_url"] == "https://contest.example/pending"


def test_feedback_changes_rank_weights_and_reset_restores_defaults(client: TestClient, monkeypatch) -> None:
    def getter(url: str) -> str:
        if "mcm" in url:
            return _fixture("mcm-home.html")
        return _fixture("arxiv-api.xml")

    monkeypatch.setattr("app.information.http_get", getter)
    contests = _source(
        client,
        name="全国大学生数学建模竞赛",
        source_type="web",
        endpoint="https://www.mcm.edu.cn/",
        category="competition",
    )
    client.post(f"/api/v1/sources/{contests['id']}/fetch", headers=auth_headers())
    client.post("/api/v1/profile/identity", headers=auth_headers(), json={"identity_type": "student"})
    client.put(
        "/api/v1/profile",
        headers=auth_headers(),
        json={"interests": [{"kind": "competition", "value": "数学建模", "origin": "explicit"}]},
    )
    before = client.get("/api/v1/rank-weights", headers=auth_headers()).json()
    assert before == {"alpha": 0.35, "beta": 0.30, "gamma": 0.15, "delta": 0.20}
    items = client.get("/api/v1/information", headers=auth_headers()).json()["items"]
    marked = client.post(
        f"/api/v1/information/{items[0]['id']}/feedback",
        headers=auth_headers(),
        json={"action": "not_interested"},
    )
    assert marked.status_code == 200, marked.text
    after = client.get("/api/v1/rank-weights", headers=auth_headers()).json()
    assert after != before
    assert abs(sum(after.values()) - 1) < 0.001
    for value in after.values():
        assert 0.10 <= value <= 0.50
    restored = client.post("/api/v1/rank-weights/reset", headers=auth_headers())
    assert restored.status_code == 200, restored.text
    assert restored.json() == before


def test_briefing_includes_high_score_information_with_the_source_link(client: TestClient, monkeypatch) -> None:
    monkeypatch.setattr("app.information.http_get", lambda _url: _fixture("arxiv-api.xml"))
    papers = _source(client, name="arXiv")
    client.post(f"/api/v1/sources/{papers['id']}/fetch", headers=auth_headers())
    client.post("/api/v1/profile/identity", headers=auth_headers(), json={"identity_type": "student"})
    client.put(
        "/api/v1/profile",
        headers=auth_headers(),
        json={"interests": [{"kind": "research", "value": "科研前沿", "origin": "explicit"}]},
    )
    dashboard = client.get("/api/v1/dashboard/today", headers=auth_headers()).json()
    assert dashboard["briefing"] is not None
    assert "建议先看的资讯" in dashboard["briefing"]
    assert "https://arxiv.org/abs/2612.11716v1" in dashboard["briefing"]
    assert "新资讯" not in dashboard["briefing"]


def test_purge_restores_default_rank_weights(client: TestClient, monkeypatch) -> None:
    def getter(url: str) -> str:
        return _fixture("mcm-home.html")

    monkeypatch.setattr("app.information.http_get", getter)
    contests = _source(
        client,
        name="全国大学生数学建模竞赛",
        source_type="web",
        endpoint="https://www.mcm.edu.cn/",
        category="competition",
    )
    client.post(f"/api/v1/sources/{contests['id']}/fetch", headers=auth_headers())
    items = client.get("/api/v1/information", headers=auth_headers()).json()["items"]
    client.post(
        f"/api/v1/information/{items[0]['id']}/feedback",
        headers=auth_headers(),
        json={"action": "favorite"},
    )
    changed = client.get("/api/v1/rank-weights", headers=auth_headers()).json()
    assert changed["delta"] != 0.20
    purged = client.post("/api/v1/data/purge", headers=auth_headers())
    assert purged.status_code == 200, purged.text
    restored = client.get("/api/v1/rank-weights", headers=auth_headers()).json()
    assert restored == {"alpha": 0.35, "beta": 0.30, "gamma": 0.15, "delta": 0.20}
