from datetime import datetime, timedelta, UTC
from io import BytesIO

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from pydantic import ValidationError
from sqlalchemy import func, select

from app.core.config import ReminderTemplate, Settings, settings
from app.core.deps import get_db
from app.core.security import create_access_token
from app.main import app
from app.models.activity import Activity
from app.models.enums import ActivityStatus
from app.models.media import StoredImage
from app.models.notification import Notice
from app.models.user import User
from app.services import notices, wechat_moderation

API = "/api/v1"


@pytest.fixture()
def client(db):
    app.dependency_overrides[get_db] = lambda: db
    try:
        with TestClient(app) as c:
            yield c
    finally:
        app.dependency_overrides.clear()


def auth(user):
    return {"Authorization": "Bearer " + create_access_token(user.id, user.role)}


def picture():
    buf = BytesIO()
    Image.effect_noise((1700, 1250), 90).save(buf, "JPEG", quality=94, exif=b"Exif\0\0")
    return {"file": ("campus.jpg", buf.getvalue(), "image/jpeg")}


def test_avatar_requires_owner_and_respects_visibility(ctx, client):
    owner, peer = ctx.user("張晨"), ctx.user("黃俊傑")
    response = client.post(API + "/images/avatar", headers=auth(owner), files=picture())
    assert response.status_code == 201, response.text
    url = response.json()["url"]
    assert client.get(API + url).status_code == 401
    assert client.get(API + url, headers=auth(peer)).status_code == 404
    assert client.put(API + "/me/profile", headers=auth(peer), json={"avatar_url": url}).status_code == 422
    saved = client.put(API + "/me/profile", headers=auth(owner), json={"avatar_url": url})
    assert saved.json()["avatar_url"] == url
    image = client.get(API + url, headers=auth(peer))
    assert image.status_code == 200 and image.headers["content-type"] == "image/jpeg"
    assert len(image.content) <= 100 * 1024
    with Image.open(BytesIO(image.content)) as result:
        assert result.size == (512, 512) and not result.getexif()
    client.put(API + "/me/profile", headers=auth(owner), json={"basic_visibility": "private"})
    assert client.get(API + url, headers=auth(peer)).status_code == 404
    client.put(API + "/me/profile", headers=auth(owner), json={"avatar_url": None})
    assert client.get(API + "/me/profile", headers=auth(owner)).json()["avatar_url"] is None


def test_corrupt_files_and_fake_paths_rejected(ctx, client):
    headers = auth(ctx.user("張晨"))
    for file in (b"fake", b"<svg/>", b"\xff\xd8\xff"):
        res = client.post(API + "/images/avatar", files={"file": ("a.jpg", file, "image/jpeg")}, headers=headers)
        assert res.status_code == 422
    assert client.post(API + "/images/article", files=picture(), headers=headers).status_code == 403
    for path in ("wxfile://tmp/test", "https://tmp/test", "/images/abc"):
        res = client.post(API + "/activities/1/photos", headers=headers, json={"file_url": path})
        assert res.status_code == 422
    assert ctx.db.scalar(select(func.count()).select_from(StoredImage)) == 0


def activity(ctx, cover=None):
    now = datetime.now(UTC)
    row = Activity(title="校友返校日", cover_url=cover, description="校园参观", location="校门",
                   start_at=now + timedelta(days=1), end_at=now + timedelta(days=2),
                   signup_start_at=now, signup_end_at=now + timedelta(hours=12),
                   status=ActivityStatus.SIGNING, created_by=ctx.user("MAG").id)
    ctx.db.add(row)
    ctx.db.flush()
    return row


def test_album_approval_controls_actual_bytes(ctx, client):
    owner, peer, admin = [auth(ctx.user(n)) for n in ("張晨", "黃俊傑", "MAG")]
    path = API + f"/activities/{activity(ctx).id}/photos"
    res = client.post(path + "/upload", headers=owner, files=picture())
    assert res.status_code == 201 and res.json()["status"] == "pending"
    url = API + res.json()["file_url"]
    assert client.get(url, headers=peer).status_code == 404
    data = client.get(url, headers=owner).content
    assert 0 < len(data) <= 500 * 1024 and data.startswith(b"\xff\xd8")
    assert client.get(url, headers=admin).content == data
    assert client.post(API + f"/admin/photos/{res.json()['id']}/approve", headers=admin).status_code == 200
    assert client.get(url, headers=peer).content == data
    assert client.get(path, headers=peer).json()[0]["file_url"] == res.json()["file_url"]


def test_covers_visible_only_after_publish(ctx, client):
    admin, member = auth(ctx.user("MAG")), auth(ctx.user("張晨"))
    url = client.post(API + "/images/article", headers=admin, files=picture()).json()["url"]
    body = {"title": "返校日安排", "content": "时间安排", "type": "announcement", "status": "draft", "cover_url": url}
    result = client.post(API + "/admin/articles", json=body, headers=admin)
    assert result.status_code == 201, result.text
    assert client.get(API + url, headers=member).status_code == 404
    path = API + "/admin/articles/" + str(result.json()["id"])
    assert client.put(path, headers=admin, json={"status": "published"}).status_code == 200
    image = client.get(API + url, headers=member)
    assert image.status_code == 200 and len(image.content) <= 300 * 1024
    other = client.post(API + "/images/activity", headers=admin, files=picture()).json()["url"]
    assert client.put(path, headers=admin, json={"cover_url": other}).status_code == 422
    assert client.get(API + other, headers=member).status_code == 404
    activity(ctx, other)
    assert client.get(API + other, headers=member).status_code == 200


def enable(monkeypatch):
    # Stub both moderation and delivery. Never contact WeChat from tests.
    monkeypatch.setattr(wechat_moderation, "check_alumni_message", lambda *args: None)
    monkeypatch.setattr(settings, "wechat_mock_login", False)
    monkeypatch.setattr(settings, "wechat_notifications", True)
    monkeypatch.setattr(settings, "wechat_templates", {
        kind: ReminderTemplate(template_id=kind, fields={"thing1": "result", "time2": "time"})
        for kind in ("request", "message", "review")
    })


def grant(client, user, kind, accepted=True):
    return client.put(API + "/me/reminders/" + kind, headers=auth(user),
                      json={"template_id": kind, "accepted": accepted})


def test_reminders_opt_in_and_dedup(ctx, client, monkeypatch):
    sender, receiver = ctx.user("張晨"), ctx.user("黃俊傑")
    receiver.openid = "receiver"
    ctx.db.flush()
    assert client.get(API + "/me/reminders", headers=auth(receiver)).json() == []
    assert grant(client, receiver, "message").status_code == 409
    enable(monkeypatch)
    for kind in ("request", "message"):
        assert grant(client, receiver, kind).status_code == 204
    outgoing = API + f"/connections/{receiver.id}"
    incoming = API + f"/connections/{sender.id}"
    for _ in range(2):
        client.post(outgoing + "/request", headers=auth(sender), json={})
    client.post(incoming + "/respond", headers=auth(receiver), json={"action": "accept"})
    for key in ["message-1", "message-1", "message-2"]:
        res = client.post(outgoing + "/messages", headers=auth(sender),
                          json={"message": "私人内容", "client_id": key})
        assert res.status_code == 201
    rows = list(ctx.db.scalars(select(Notice).order_by(Notice.id)))
    assert [r.kind for r in rows] == ["request", "message"]
    assert all(r.user_id == receiver.id for r in rows)
    calls = []
    class Success:
        def raise_for_status(self):
            pass
        def json(self):
            return {"errcode": 0}
    monkeypatch.setattr(notices, "_access_token", lambda: "test")
    monkeypatch.setattr(notices.httpx, "post", lambda *a, **kw: calls.append(kw["json"]) or Success())
    assert notices.deliver_one(ctx.db)
    assert notices.deliver_one(ctx.db)
    assert not notices.deliver_one(ctx.db)
    assert len(calls) == 2 and "私人内容" not in str(calls)
    assert all(r.status == "sent" for r in rows)
    grant(client, receiver, "message")
    grant(client, receiver, "message", False)
    notices.enqueue(ctx.db, receiver.id, "message", "测试")
    ctx.db.flush()
    assert not notices.deliver_one(ctx.db)


def test_class_review_and_reapplication(ctx, client, monkeypatch):
    enable(monkeypatch)
    user = User(openid="new-member", name="新同学")
    ctx.db.add(user)
    ctx.db.flush()
    admin = auth(ctx.user("MAG"))
    path = API + "/me/affiliation"
    admin_path = API + "/admin/affiliation-requests"
    data = {"class_id": ctx.class_id_for("張晨"), "name": "李明", "note": " 曾用名李小明 "}
    assert grant(client, user, "review").status_code == 204
    assert client.post(path, headers=auth(user), json=data).status_code == 200
    item = client.get(admin_path, headers=admin).json()[0]
    assert item["note"] == "曾用名李小明"
    choice = {"requested_at": item["requested_at"], "reason": "请核对年级"}
    decision = admin_path + f"/{user.id}"
    assert client.post(decision + "/reject", headers=admin, json=choice).status_code == 200
    assert client.get(path, headers=auth(user)).json()["rejection_reason"] == choice["reason"]
    assert ctx.db.scalar(select(Notice)).result == "已退回"
    assert client.post(path, headers=auth(user), json=data).status_code == 200
    assert client.post(decision + "/approve", headers=admin, json=choice).status_code == 409
    assert client.post(decision + "/approve", headers=admin).status_code == 200
    result = client.get(path, headers=auth(user)).json()
    assert result["class_id"] == data["class_id"] and not result.get("rejection_reason")


def test_production_disallows_mock_and_missing_credentials():
    with pytest.raises(ValidationError):
        Settings(app_env="production", wechat_mock_login=True, wechat_appid="a", wechat_secret="b")
    with pytest.raises(ValidationError):
        Settings(app_env="PROD", wechat_mock_login=False, wechat_secret="")
