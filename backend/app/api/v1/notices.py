from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert

from app.core.deps import CurrentUser, DbSession
from app.models.notification import Subscription
from app.services.notices import templates

router = APIRouter(prefix="/me/reminders", tags=["reminders"])


class Choice(BaseModel):
    template_id: str
    accepted: bool


@router.get("")
def options(user: CurrentUser, db: DbSession):
    if not templates() or not user.openid:
        return []
    saved = {s.kind: s.template_id for s in db.scalars(
        select(Subscription).where(Subscription.user_id == user.id)
    )}
    return [{"kind": kind, "template_id": item.template_id, "active": saved.get(kind) == item.template_id}
            for kind, item in templates().items()]


@router.put("/{kind}", status_code=204)
def choose(kind: str, payload: Choice, user: CurrentUser, db: DbSession):
    template = templates().get(kind)
    if not user.openid or not template or template.template_id != payload.template_id:
        raise HTTPException(409, "提醒暂不可用，请刷新重试")
    if payload.accepted:
        db.execute(insert(Subscription).values(user_id=user.id, kind=kind, template_id=template.template_id)
                   .on_conflict_do_update(index_elements=["user_id", "kind"], set_={"template_id": template.template_id}))
    else:
        db.execute(delete(Subscription).where(Subscription.user_id == user.id, Subscription.kind == kind))
    db.commit()
