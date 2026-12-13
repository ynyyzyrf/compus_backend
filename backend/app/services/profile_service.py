"""Read / update the current user's profile."""

from sqlalchemy.orm import Session

from app.models.user import User
from app.services.images import validate_reference
from app.schemas.profile import MyProfileUpdate


def get_my_profile(db: Session, user: User) -> User:
    return user


def update_my_profile(db: Session, user: User, payload: MyProfileUpdate) -> User:
    data = payload.model_dump(exclude_unset=True)
    if "avatar_url" in data and data["avatar_url"] != user.avatar_url:
        validate_reference(db, data["avatar_url"], "avatar", user.id)
    for key, value in data.items():
        setattr(user, key, value)
    if data.get("basic_visibility") == "private":
        user.alumni_discoverable = False
    db.commit()
    db.refresh(user)
    return user
