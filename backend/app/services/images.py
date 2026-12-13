"""Only store freshly encoded JPEGs. API paths stay independent of host and storage."""
from datetime import timedelta
from io import BytesIO
from uuid import UUID

from fastapi import HTTPException, UploadFile
from PIL import Image, ImageOps
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.activity import Activity, Photo
from app.models.content import Article
from app.models.enums import ActivityStatus, PhotoStatus, Role, Status
from app.models.media import StoredImage
from app.models.user import User
from app.services import article_service, directory_service
from app.services.directory_permission import get_primary_class_id
from app.services.org_tree import load_org_tree

LIMITS = {"avatar": (512, 100), "activity": (1600, 300), "article": (1600, 300), "album": (2048, 500)}
MAX_INPUT = 10 * 1024 * 1024


def encode(file: UploadFile, kind: str) -> bytes:
    if file.size is not None and file.size > MAX_INPUT:
        raise HTTPException(413, "图片不能超过 10 MB")
    side, kilobytes = LIMITS[kind]
    try:
        with Image.open(file.file, formats=["JPEG", "PNG", "WEBP"]) as source:
            if source.width * source.height > 24_000_000 or getattr(source, "is_animated", False):
                raise HTTPException(422, "请选择不超过 2400 万像素的静态图片")
            source.draft("RGB", (side, side))
            image = ImageOps.exif_transpose(source)
            if kind == "avatar":
                size = min(side, *image.size)
                image = ImageOps.fit(image, (size, size))
            else:
                image.thumbnail((side, side), Image.Resampling.LANCZOS)
            if image.has_transparency_data:
                rgba = image.convert("RGBA")
                image = Image.new("RGB", image.size, "white")
                image.paste(rgba, mask=rgba.getchannel("A"))
            else:
                image = image.convert("RGB")
            image.info.clear()
            for quality in (87, 78, 68, 62, 60, 58):
                output = BytesIO()
                image.save(output, "JPEG", quality=quality, optimize=True)
                if output.tell() <= kilobytes * 1024:
                    return output.getvalue()
                if quality <= 68:
                    image.thumbnail((int(image.width * .75) or 1, int(image.height * .75) or 1))
    except (Image.DecompressionBombError, OSError, ValueError, SyntaxError) as exc:
        raise HTTPException(422, "图片无效，请选择 JPG、PNG 或 WebP 图片") from exc
    raise HTTPException(413, "图片过大，请缩小后重试")


def store(db: Session, user: User, file: UploadFile, kind: str) -> StoredImage:
    if kind in ("article", "activity") and user.role != Role.SUPER_ADMIN:
        raise HTTPException(403, "仅超级管理员可上传封面")
    data = encode(file, kind)
    db.execute(select(User.id).where(User.id == user.id).with_for_update())
    count = db.scalar(select(func.count()).select_from(StoredImage).where(
        StoredImage.owner_id == user.id, StoredImage.created_at > func.now() - timedelta(days=1)
    ))
    if count >= (500 if user.role == Role.SUPER_ADMIN else 50):
        raise HTTPException(429, "今日图片上传次数已达上限")
    row = StoredImage(owner_id=user.id, data=data, kind=kind)
    db.add(row)
    db.flush()
    return row


def validate_reference(db: Session, url: str | None, kind: str, owner_id: int | None = None):
    if url is None:
        return
    if len(url) > 512 or url.startswith(("https://tmp/", "http://tmp/")):
        raise HTTPException(422, "封面链接无效，请重新上传")
    if kind != "avatar" and url.startswith(("https://", "http://")):
        return
    try:
        key = UUID(url.removeprefix("/images/"))
    except ValueError:
        raise HTTPException(422, "请重新上传图片") from None
    image = db.get(StoredImage, key, with_for_update=True)
    if not image or image.url != url or image.kind != kind or (owner_id is not None and image.owner_id != owner_id):
        raise HTTPException(422, "图片不可用，请重新上传")


def readable(db: Session, user: User, image: StoredImage) -> bool:
    if user.role == Role.SUPER_ADMIN or user.id == image.owner_id:
        return True
    if image.kind == "album":
        return db.scalar(select(Photo.id).join(Activity, Activity.id == Photo.activity_id).where(
            Photo.file_url == image.url, Photo.status == PhotoStatus.APPROVED, Activity.status != ActivityStatus.DRAFT
        )) is not None
    if image.kind == "activity":
        return db.scalar(select(Activity.id).where(
            Activity.cover_url == image.url, Activity.status != ActivityStatus.DRAFT
        )) is not None
    if image.kind == "article":
        ids = db.scalars(select(Article.id).where(Article.cover_url == image.url))
        return any(article_service.get_article(db, user, key) is not None for key in ids)
    owner = db.get(User, image.owner_id) if image.owner_id else None
    if not owner or owner.avatar_url != image.url or owner.status != Status.ACTIVE:
        return False
    if directory_service.get_member(db, user, owner.id):
        return True
    class_id = get_primary_class_id(db, owner.id)
    return bool(class_id and directory_service.can_find_alumnus(db, load_org_tree(db), user, owner, class_id))
