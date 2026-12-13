"""Apply for and approve a primary class without granting access early."""

from datetime import UTC, datetime

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.organization import Membership
from app.models.user import User
from app.schemas.profile import MyAffiliation
from app.services.directory_permission import get_primary_class_id
from app.services.org_tree import load_org_tree
from app.services.notices import enqueue
from app.services import wechat_moderation


def valid_class(tree, class_id: int) -> bool:
    return tree.school_for_class(class_id) is not None


def full_path(tree, class_id: int) -> str:
    return " · ".join(tree.label(node_id) for node_id in reversed(tree.ancestors(class_id)))


def my_affiliation(db: Session, user: User) -> MyAffiliation:
    tree = load_org_tree(db)
    class_id = get_primary_class_id(db, user.id)
    pending_id = user.pending_class_id
    result = MyAffiliation(
        class_id=class_id if class_id in tree.nodes else None,
        org_path=tree.path_name(class_id) if class_id in tree.nodes else "",
        pending_class_id=pending_id if pending_id in tree.nodes else None,
        pending_org_path=full_path(tree, pending_id) if pending_id in tree.nodes else "",
    )
    if user.rejection_reason and not class_id and not pending_id:
        result.rejection_reason = user.rejection_reason
    return result


def request_affiliation(db: Session, user_id: int, class_id: int, name: str | None = None, note: str = "") -> MyAffiliation:
    user = db.scalars(select(User).where(User.id == user_id).with_for_update()).one()
    if get_primary_class_id(db, user_id) is not None:
        raise HTTPException(status_code=409, detail="已加入组织，请联络管理员修改")
    tree = load_org_tree(db)
    if not valid_class(tree, class_id):
        raise HTTPException(status_code=400, detail="请选择有效的学校、学院、系和班级")
    if user.pending_class_id and user.pending_class_id != class_id:
        raise HTTPException(status_code=409, detail="已有待审核申请，请等待管理员处理")
    if user.pending_class_id:
        return my_affiliation(db, user)
    wechat_moderation.check_alumni_message(user.openid, note.strip())
    user.affiliation_note = note.strip() or None
    user.rejection_reason = None
    if name is not None:
        user.name = name
    user.pending_class_id = class_id
    user.affiliation_requested_at = datetime.now(UTC)
    user.missing_class_note = None
    if db.is_modified(user):
        db.commit()
    return my_affiliation(db, user)


def review_affiliation(db: Session, user_id: int, approve: bool, reason: str = "",
                       expected_at: datetime | None = None) -> MyAffiliation:
    user = db.scalars(select(User).where(User.id == user_id).with_for_update()).one_or_none()
    if user is None or user.pending_class_id is None:
        raise HTTPException(status_code=404, detail="待审核申请不存在")
    if expected_at and expected_at != user.affiliation_requested_at:
        raise HTTPException(409, "申请已更新，请刷新后重新核对")
    class_id = user.pending_class_id
    tree = load_org_tree(db)
    if approve:
        if not valid_class(tree, class_id):
            raise HTTPException(status_code=409, detail="班级已失效，请退回申请")
        if get_primary_class_id(db, user_id) is not None:
            raise HTTPException(status_code=409, detail="用户已有主要班级，请先核对")
        membership = db.scalars(select(Membership).where(
            Membership.user_id == user_id, Membership.organization_id == class_id
        )).first()
        if membership:
            membership.is_primary = True
        else:
            db.add(Membership(user_id=user_id, organization_id=class_id, is_primary=True))
    user.affiliation_note = None
    user.rejection_reason = None if approve else reason.strip() or "请核对姓名和班级后重新提交"
    enqueue(db, user_id, "review", "已通过" if approve else "已退回")
    user.pending_class_id = None
    user.affiliation_requested_at = None
    db.commit()
    return my_affiliation(db, user)
