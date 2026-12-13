from threading import Lock
from time import monotonic

import httpx

from app.core.config import settings

_lock = Lock()
_token = ""
_expires_at = 0.0


def access_token() -> str:
    global _token, _expires_at
    with _lock:
        if monotonic() < _expires_at:
            return _token
        response = httpx.post(
            "https://api.weixin.qq.com/cgi-bin/stable_token",
            json={
                "grant_type": "client_credential",
                "appid": settings.wechat_appid,
                "secret": settings.wechat_secret,
            },
            timeout=5,
        )
        response.raise_for_status()
        body = response.json()
        _token = body["access_token"]
        _expires_at = monotonic() + max(0, int(body["expires_in"]) - 60)
        return _token
