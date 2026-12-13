from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Response, UploadFile

from app.core.deps import CurrentUser, DbSession
from app.models.media import StoredImage
from app.services import images

router = APIRouter(prefix="/images", tags=["images"])


@router.post("/{kind}", status_code=201)
def upload(kind: Literal["avatar", "activity", "article"], file: UploadFile, user: CurrentUser, db: DbSession):
    image = images.store(db, user, file, kind)
    url = image.url
    db.commit()
    return {"url": url}


@router.get("/{image_id}")
def download(image_id: UUID, user: CurrentUser, db: DbSession):
    image = db.get(StoredImage, image_id)
    if not image or not images.readable(db, user, image):
        raise HTTPException(404, "图片不存在")
    return Response(image.data, media_type="image/jpeg", headers={
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    })
