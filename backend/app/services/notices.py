"""One-shot WeChat reminders. Do not include private messages or personal details."""
import asyncio
import logging
from datetime import UTC, datetime, timedelta, timezone

import httpx
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from app.core.config import settings
from app.db.session import SessionLocal
from app.models.enums import Status
from app.models.notification import Notice, Subscription
from app.models.user import User
from app.services.wechat_token import access_token as _access_token

log = logging.getLogger(__name__)
TITLES = {"request": "好友申请", "message": "好友留言", "review": "班级审核"}
PAGES = {
    "request": "pages/connections/connections?tab=requests",
    "message": "pages/connections/connections?tab=friends",
    "review": "pages/mine/mine",
}


def templates():
    if not settings.wechat_notifications or settings.wechat_mock_login:
        return {}
    return settings.wechat_templates


def enqueue(db: Session, recipient: int, kind: str, result: str):
    template = templates().get(kind)
    if not template:
        return
    # DELETE RETURNING makes two concurrent events compete for a single grant.
    grant = db.scalar(delete(Subscription).where(
        Subscription.user_id == recipient, Subscription.kind == kind,
        Subscription.template_id == template.template_id,
    ).returning(Subscription.template_id))
    if grant:
        db.add(Notice(user_id=recipient, kind=kind, template_id=grant, result=result))


def deliver_one(db: Session) -> bool:
    row = db.scalar(select(Notice).where(Notice.status == "pending").order_by(Notice.id)
                    .limit(1).with_for_update(skip_locked=True))
    if not row:
        return False
    template = templates().get(row.kind)
    user = db.get(User, row.user_id)
    if (not user or not user.openid or user.status != Status.ACTIVE
            or not template or row.template_id != template.template_id
            or row.created_at < datetime.now(UTC) - timedelta(hours=1)):
        row.status = "skipped"
        db.commit()
        return True
    values = {
        "title": TITLES[row.kind], "result": row.result,
        "time": row.created_at.astimezone(timezone(timedelta(hours=8))).strftime("%Y年%m月%d日 %H:%M"),
    }
    body = {
        "touser": user.openid, "template_id": row.template_id, "page": PAGES[row.kind],
        "miniprogram_state": settings.wechat_message_state, "lang": "zh_CN",
        "data": {key: {"value": values[source]} for key, source in template.fields.items()},
    }
    # Never retry ambiguous deliveries: a network timeout can occur after WeChat accepts.
    key = row.id
    row.status = "sending"
    db.commit()
    try:
        response = httpx.post(
            "https://api.weixin.qq.com/cgi-bin/message/subscribe/send",
            params={"access_token": _access_token()}, json=body, timeout=6,
        )
        response.raise_for_status()
        code = int(response.json()["errcode"])
        status = "sent" if code == 0 else f"failed:{code}"[:24]
    except (httpx.HTTPError, ValueError, TypeError, KeyError):
        status = "unknown"
    db.execute(update(Notice).where(Notice.id == key).values(status=status))
    db.commit()
    if status != "sent":
        log.warning("WeChat reminder %s: %s", key, status)
    return True


def drain():
    with SessionLocal() as db:
        for _ in range(10):
            if not deliver_one(db):
                break


async def run_worker():
    while True:
        try:
            await asyncio.to_thread(drain)
        except Exception:
            log.error("Reminder queue unavailable")
        await asyncio.sleep(5)
