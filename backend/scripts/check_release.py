"""Run from backend with python -m scripts.check_release. Read-only and no personal details."""
import json

from sqlalchemy import text

from app.core.config import settings
from app.db.session import SessionLocal


def audit(db):
    db.execute(text("SET TRANSACTION READ ONLY"))
    report = {
        "environment": settings.app_env,
        "mock_login": settings.wechat_mock_login,
        "wechat_configured": bool(settings.wechat_appid and settings.wechat_secret),
        "notifications": settings.wechat_notifications,
        "migration": db.scalar(text("SELECT version_num FROM alembic_version")),
    }
    counts = {
        "users": "SELECT count(*) FROM users",
        "active_super_admins": "SELECT count(*) FROM users WHERE role='super_admin' AND status='active'",
        "missing_openid": "SELECT count(*) FROM users WHERE trim(coalesce(openid,''))=''",
        "sample_schools": "SELECT count(*) FROM organizations WHERE type='school' AND (name LIKE '%示例%' OR name LIKE 'XX%')",
        "classes_without_reviewer": """SELECT count(*) FROM organizations o WHERE o.type='class'
           AND o.status='active' AND NOT EXISTS (
             SELECT 1 FROM class_administrators a JOIN users u ON u.id=a.user_id
             WHERE a.organization_id=o.id AND u.status='active')""",
        "unassigned_users": """SELECT count(*) FROM users u WHERE u.pending_class_id IS NULL AND NOT EXISTS
           (SELECT 1 FROM memberships m WHERE m.user_id=u.id AND m.is_primary)""",
        "pending_applications": "SELECT count(*) FROM users WHERE pending_class_id IS NOT NULL",
        "legacy_temp_photos": """SELECT count(*) FROM photos WHERE file_url LIKE 'wxfile:%'
           OR file_url LIKE 'http://tmp/%' OR file_url LIKE 'https://tmp/%'""",
    }
    if db.scalar(text("SELECT to_regclass('images') IS NOT NULL")):
        counts["image_bytes"] = "SELECT coalesce(sum(octet_length(data)),0) FROM images"
        counts["unused_images_older_than_day"] = """SELECT count(*) FROM images i
            WHERE i.created_at < now() - interval '24 hours'
            AND NOT EXISTS (SELECT 1 FROM users WHERE avatar_url='/images/' || i.id::text)
            AND NOT EXISTS (SELECT 1 FROM activities WHERE cover_url='/images/' || i.id::text)
            AND NOT EXISTS (SELECT 1 FROM articles WHERE cover_url='/images/' || i.id::text)
            AND NOT EXISTS (SELECT 1 FROM photos WHERE file_url='/images/' || i.id::text)"""
    if db.scalar(text("SELECT to_regclass('notices') IS NOT NULL")):
        counts["delivery_needs_review"] = """SELECT count(*) FROM notices
            WHERE status LIKE 'failed:%' OR status='unknown'
            OR (status='sending' AND created_at < now() - interval '5 minutes')"""
    return {**report, **{key: db.scalar(text(sql)) for key, sql in counts.items()}}


if __name__ == "__main__":
    with SessionLocal() as session:
        print(json.dumps(audit(session), indent=2))
