from functools import lru_cache

import httpx

from app.core.config import settings
from app.services.wechat_token import access_token


@lru_cache(maxsize=64)
def poster_code(activity_id: int, version: str) -> tuple[bytes, str]:
    """Only successful, non-personal activity codes are cached."""
    response = httpx.post(
        "https://api.weixin.qq.com/wxa/getwxacodeunlimit",
        params={"access_token": access_token()},
        json={
            "scene": f"a{activity_id}",
            "page": "pages/login/login",
            "width": 430,
            "env_version": version,
            "check_path": version == "release",
        },
        timeout=5,
    )
    response.raise_for_status()
    data = response.content
    if data.startswith(b"\xff\xd8\xff"):
        return data, "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return data, "image/png"
    raise ValueError("未获取到小程序码")


def optional_code(activity_id: int) -> tuple[bytes, str] | None:
    if settings.wechat_mock_login or not settings.wechat_appid or not settings.wechat_secret:
        return None
    try:
        return poster_code(activity_id, settings.wechat_poster_version)
    except (httpx.HTTPError, KeyError, ValueError, TypeError):
        return None
