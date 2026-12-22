from datetime import datetime, timezone
from uuid import uuid4

import pymupdf
from fastapi.testclient import TestClient

from app.information import refresh_due
from app.models import InformationItem, InformationSource
from tests.conftest import auth_headers


def _notice_pdf(text: str) -> bytes:
    document = pymupdf.open()
    page = document.new_page()
    page.insert_text(pymupdf.Point(72, 80), text, fontname='china-s', fontsize=12)
    data = document.tobytes()
    document.close()
    return data


def _save(client: TestClient, **extra: object) -> dict:
    payload = {
        "page_url": "https://portal.example.com/notices",
        "page_title": "校内通知",
        "items": [
            {"title": "关于期末考试的通知", "url": "https://portal.example.com/exam"},
            {"title": "图书馆闭馆安排", "url": "https://portal.example.com/library"},
        ],
    }
    payload.update(extra)
    response = client.post("/api/v1/information/signed-pages", headers=auth_headers(), json=payload)
    assert response.status_code == 200, response.text
    return response.json()


def test_signed_notices_stay_in_the_list_and_scholarship_can_be_filtered(client: TestClient) -> None:
    identity = client.post("/api/v1/profile/identity", headers=auth_headers(), json={"identity_type": "student"})
    assert identity.status_code == 200, identity.text
    interest = client.post(
        "/api/v1/interests",
        headers=auth_headers(),
        json={"kind": "domain", "value": "人工智能", "origin": "explicit"},
    )
    assert interest.status_code == 200, interest.text
    _save(
        client,
        items=[
            {
                "title": "研究生奖学金公示",
                "url": "https://portal.example.com/scholarship",
                "published_at": "2026-12-01T09:00:00",
            },
            {"title": "图书馆闭馆安排", "url": "https://portal.example.com/library"},
        ],
    )
    listed = client.get("/api/v1/information", headers=auth_headers()).json()["items"]
    by_title = {item["title"]: item for item in listed}
    assert set(by_title) >= {"研究生奖学金公示", "图书馆闭馆安排"}
    assert by_title["研究生奖学金公示"]["category"] == "scholarship"
    assert by_title["研究生奖学金公示"]["published_at"].startswith("2026-12-01")
    assert by_title["图书馆闭馆安排"]["category"] == "campus"
    scholarship = client.get("/api/v1/information", headers=auth_headers(), params={"category": "scholarship"}).json()["items"]
    assert [item["title"] for item in scholarship] == ["研究生奖学金公示"]


def test_signed_page_saves_the_links_the_user_chose(client: TestClient) -> None:
    saved = _save(client)
    source = saved["source"]
    assert source["config"]["kind"] == "signed-in"
    assert source["enabled"] is False
    assert source["name"] == "校内通知"
    assert saved["inserted"] == 2
    items = client.get("/api/v1/information", headers=auth_headers()).json()["items"]
    by_title = {item["title"]: item for item in items}
    assert by_title["关于期末考试的通知"]["canonical_url"] == "https://portal.example.com/exam"
    assert by_title["关于期末考试的通知"]["published_at"] is None
    assert by_title["图书馆闭馆安排"]["canonical_url"] == "https://portal.example.com/library"


def test_reading_the_same_page_again_updates_the_title(client: TestClient) -> None:
    _save(client)
    again = _save(
        client,
        items=[{"title": "期末考试安排有更新", "url": "https://portal.example.com/exam"}],
    )
    assert again["inserted"] == 0
    assert again["updated"] == 1
    titles = [item["title"] for item in client.get("/api/v1/information", headers=auth_headers()).json()["items"]]
    assert titles.count("期末考试安排有更新") == 1
    assert "关于期末考试的通知" not in titles
    assert "图书馆闭馆安排" in titles


def test_refreshing_a_signed_page_does_not_fetch_it(client: TestClient, monkeypatch) -> None:
    def fail_if_called(_url: str) -> str:
        raise AssertionError("登录后的来源不应该再去抓网页")

    monkeypatch.setattr("app.information.http_get", fail_if_called)
    source_id = _save(client)["source"]["id"]
    refreshed = client.post(f"/api/v1/sources/{source_id}/fetch", headers=auth_headers())
    assert refreshed.status_code == 200, refreshed.text
    body = refreshed.json()
    assert body["status"] == "error"
    assert "后台" in body["error"]
    assert body["inserted"] == 0
    titles = [item["title"] for item in client.get("/api/v1/information", headers=auth_headers()).json()["items"]]
    assert "关于期末考试的通知" in titles
    db = client.app.state.session_factory()
    try:
        message = refresh_due(db, fail_if_called)
    finally:
        db.close()
    assert message == "没有到点的信息源"


def test_signed_failure_keeps_existing_items(client: TestClient) -> None:
    _save(client)
    response = client.post(
        "/api/v1/information/signed-pages/failure",
        headers=auth_headers(),
        json={"page_url": "https://portal.example.com/notices", "message": "还停在登录页，原来的条目还在"},
    )
    assert response.status_code == 200, response.text
    assert response.json()["noted"] is True
    source = client.get("/api/v1/sources", headers=auth_headers()).json()["items"][0]
    assert source["last_status"] == "error"
    assert "登录页" in source["last_error"]
    titles = [item["title"] for item in client.get("/api/v1/information", headers=auth_headers()).json()["items"]]
    assert "关于期末考试的通知" in titles
    missing = client.post(
        "/api/v1/information/signed-pages/failure",
        headers=auth_headers(),
        json={"page_url": "https://portal.example.com/other", "message": "这个页面没有打开，原来的条目还在"},
    )
    assert missing.status_code == 200, missing.text
    assert missing.json()["noted"] is True
    sources = client.get("/api/v1/sources", headers=auth_headers()).json()["items"]
    assert any(item["endpoint"] == "https://portal.example.com/other" and "没有打开" in item["last_error"] for item in sources)


def test_signed_page_rejects_a_private_address(client: TestClient) -> None:
    response = client.post(
        "/api/v1/information/signed-pages",
        headers=auth_headers(),
        json={
            "page_url": "http://127.0.0.1/secret",
            "page_title": "本机",
            "items": [{"title": "不该保存的通知", "url": "https://portal.example.com/ok"}],
        },
    )
    assert response.status_code == 422
    assert response.json()["error"]["message"] == "不采集本机或内网地址"
    assert client.get("/api/v1/sources", headers=auth_headers()).json()["items"] == []


def test_signed_page_rejects_a_credential_in_the_link(client: TestClient) -> None:
    response = client.post(
        "/api/v1/information/signed-pages",
        headers=auth_headers(),
        json={
            "page_url": "https://portal.example.com/notices",
            "page_title": "校内通知",
            "items": [{"title": "不该保存的通知", "url": "https://user:secret@portal.example.com/exam"}],
        },
    )
    assert response.status_code == 422
    assert "账号" in response.json()["error"]["message"]


def test_same_notice_stays_once_when_the_address_changes(client: TestClient) -> None:
    first = _save(
        client,
        items=[{"title": "图书馆闭馆安排", "url": "https://campus.example/portal/index.html#pim_id=1002"}],
    )
    assert first["inserted"] == 1
    again = _save(
        client,
        items=[
            {
                "title": "图书馆闭馆安排",
                "url": "https://vpn.example/prefix/portal/index.html#act=sems-demo_detail&pim_id=1002",
            }
        ],
    )
    assert again["inserted"] == 0
    assert again["updated"] == 1
    items = client.get("/api/v1/information", headers=auth_headers()).json()["items"]
    matched = [item for item in items if item["title"] == "图书馆闭馆安排"]
    assert len(matched) == 1
    assert matched[0]["canonical_url"] == "https://vpn.example/prefix/portal/index.html#act=sems-demo_detail&pim_id=1002"


def test_existing_copies_of_the_same_notice_collapse_to_one(client: TestClient) -> None:
    saved = _save(
        client,
        items=[{"title": "图书馆闭馆安排", "url": "https://campus.example/portal/index.html#pim_id=1002"}],
    )
    source_id = saved["source"]["id"]
    db = client.app.state.session_factory()
    try:
        source = db.get(InformationSource, source_id)
        assert source is not None
        now = datetime.now(timezone.utc)
        db.add(
            InformationItem(
                id=str(uuid4()),
                source_id=source_id,
                title="图书馆闭馆安排",
                category="campus",
                external_id="https://vpn.example/prefix/portal/index.html#pim_id=1002",
                canonical_url="https://vpn.example/prefix/portal/index.html#pim_id=1002",
                content_hash="dup",
                summary=None,
                published_at=None,
                fetched_at=now,
                updated_at=now,
                credibility="unknown",
                time_status="unconfirmed",
                read_at=None,
                feedback="favorite",
            )
        )
        db.commit()
    finally:
        db.close()
    items = client.get("/api/v1/information", headers=auth_headers()).json()["items"]
    matched = [item for item in items if item["title"] == "图书馆闭馆安排"]
    assert len(matched) == 1
    assert matched[0]["feedback"] == "favorite"


def test_signed_page_keeps_a_long_portal_address(client: TestClient) -> None:
    page = "https://portal.example.com/" + ("n" * 600)
    link = "https://portal.example.com/item/" + ("a" * 600)
    saved = _save(client, page_url=page, items=[{"title": "一条很长的通知链接", "url": link}])
    assert saved["source"]["endpoint"] == page
    items = client.get("/api/v1/information", headers=auth_headers()).json()["items"]
    assert items[0]["canonical_url"] == link
    assert items[0]["title"] == "一条很长的通知链接"


def test_signed_excerpt_stays_after_the_page_is_read_again(client: TestClient) -> None:
    _save(
        client,
        items=[
            {
                "title": "研究生奖学金公示",
                "url": "https://portal.example.com/scholarship",
                "published_at": "2026-12-01T09:00:00",
            }
        ],
    )
    item = client.get("/api/v1/information", headers=auth_headers()).json()["items"][0]
    needed = client.post(
        "/api/v1/assistant/notice-excerpts",
        headers=auth_headers(),
        json={"question": "最近学校有什么奖学金相关内容"},
    )
    assert needed.status_code == 200, needed.text
    assert needed.json()["items"] == [
        {
            "id": item["id"],
            "url": "https://portal.example.com/scholarship",
            "list_url": "https://portal.example.com/notices",
        }
    ]
    saved = client.post(
        f"/api/v1/information/{item['id']}/excerpt",
        headers=auth_headers(),
        json={"summary": "本次公示列出拟获奖研究生名单，公示期为五个工作日。"},
    )
    assert saved.status_code == 200, saved.text
    again = client.post(
        "/api/v1/assistant/notice-excerpts",
        headers=auth_headers(),
        json={"question": "最近学校有什么奖学金相关内容"},
    )
    assert again.json()["items"] == []
    _save(
        client,
        items=[
            {
                "title": "研究生奖学金公示",
                "url": "https://portal.example.com/scholarship",
                "published_at": "2026-12-01T09:00:00",
            }
        ],
    )
    kept = client.get("/api/v1/information", headers=auth_headers()).json()["items"][0]
    assert kept["summary"] == "本次公示列出拟获奖研究生名单，公示期为五个工作日。"


def test_list_page_text_is_not_kept_as_a_notice_excerpt(client: TestClient) -> None:
    _save(
        client,
        items=[
            {
                "title": "研究生奖学金公示",
                "url": "https://portal.example.com/scholarship",
                "published_at": "2026-12-01T09:00:00",
            }
        ],
    )
    item = client.get("/api/v1/information", headers=auth_headers()).json()["items"][0]
    rejected = client.post(
        f"/api/v1/information/{item['id']}/excerpt",
        headers=auth_headers(),
        json={"summary": "全部信息 您可以拖动模块调整显示顺序 默认布局 添加页面组件 取消 完成 全部信息 收起"},
    )
    assert rejected.status_code == 422
    path_only = client.post(
        f"/api/v1/information/{item['id']}/excerpt",
        headers=auth_headers(),
        json={"summary": "uploadfiles/pim/notice.pdf"},
    )
    assert path_only.status_code == 422
    metadata = client.post(
        f"/api/v1/information/{item['id']}/excerpt",
        headers=auth_headers(),
        json={"summary": "研究生院办公室 学校通知公告 2026-12-01 09:00:00"},
    )
    assert metadata.status_code == 422
    header = client.post(
        f"/api/v1/information/{item['id']}/excerpt",
        headers=auth_headers(),
        json={"summary": "教务部（研究生院） 教学信息 2026-12-21 15:55:02"},
    )
    assert header.status_code == 422
    needed = client.post(
        "/api/v1/assistant/notice-excerpts",
        headers=auth_headers(),
        json={"question": "最近学校有什么奖学金相关内容"},
    )
    assert needed.status_code == 200, needed.text
    assert needed.json()["items"][0]["id"] == item["id"]
    listed = client.get("/api/v1/information", headers=auth_headers()).json()["items"][0]
    assert listed["summary"] is None


def test_notice_pdf_text_keeps_the_chinese_body(client: TestClient) -> None:
    response = client.post(
        "/api/v1/information/pdf-text",
        headers={**auth_headers(), "Content-Type": "application/pdf"},
        content=_notice_pdf("本次公示列出拟获奖研究生名单，公示期为五个工作日。"),
    )
    assert response.status_code == 200, response.text
    assert "本次公示列出拟获奖研究生名单" in response.json()["text"]
    empty = client.post(
        "/api/v1/information/pdf-text",
        headers={**auth_headers(), "Content-Type": "application/pdf"},
        content=b"%PDF-1.4 empty",
    )
    assert empty.status_code == 200, empty.text
    assert empty.json()["text"] == ""


def test_public_item_cannot_take_a_signed_excerpt(client: TestClient, monkeypatch) -> None:
    page = "<html><body><a href='https://example.com/contest'>数学建模竞赛报名</a></body></html>"
    monkeypatch.setattr("app.information.http_get", lambda url: page)
    source = client.post(
        "/api/v1/sources",
        headers=auth_headers(),
        json={
            "name": "公开竞赛页",
            "source_type": "web",
            "endpoint": "https://example.com/contest",
            "config": {},
            "credibility": "low",
            "category": "competition",
            "fetch_interval_minutes": 360,
        },
    )
    assert source.status_code == 200, source.text
    fetched = client.post(f"/api/v1/sources/{source.json()['id']}/fetch", headers=auth_headers())
    assert fetched.status_code == 200, fetched.text
    item = client.get("/api/v1/information", headers=auth_headers()).json()["items"][0]
    rejected = client.post(
        f"/api/v1/information/{item['id']}/excerpt",
        headers=auth_headers(),
        json={"summary": "本次公示列出拟获奖研究生名单，公示期为五个工作日。"},
    )
    assert rejected.status_code == 422
    assert "登录后读取" in rejected.json()["error"]["message"]
