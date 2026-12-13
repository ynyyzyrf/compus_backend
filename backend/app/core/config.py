from functools import lru_cache
from typing import Literal

from pydantic import AliasChoices, BaseModel, Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class ReminderTemplate(BaseModel):
    template_id: str = Field(pattern=r"^[\w-]{1,128}$")
    fields: dict[str, Literal["title", "result", "time"]] = Field(min_length=1)


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env", env_file_encoding="utf-8", extra="ignore"
    )

    app_env: str = "development"

    database_url: str = Field(
        validation_alias=AliasChoices(
            "DATABASE_URL",
            "POSTGRES_CONNECTION_STRING",
            "POSTGRES_URL",
        )
    )
    test_database_url: str | None = None

    jwt_secret: str
    jwt_expire_minutes: int = 60 * 24 * 7

    wechat_appid: str = ""
    wechat_secret: str = ""
    # True only in local dev: bypass jscode2session and enable dev impersonation.
    wechat_mock_login: bool = False
    wechat_poster_version: Literal["develop", "trial", "release"] = "release"
    wechat_notifications: bool = False
    wechat_templates: dict[Literal["request", "message", "review"], ReminderTemplate] = Field(default_factory=dict)
    wechat_message_state: Literal["developer", "trial", "formal"] = "formal"

    cors_origins: str = ""

    storage_driver: str = "local"
    storage_local_dir: str = "./storage_data"

    openai_api_key: str = ""
    openai_base_url: str = "https://api.openai.com/v1"
    openai_model: str = ""

    @field_validator("database_url")
    @classmethod
    def normalize_database_url(cls, value: str) -> str:
        if value.startswith("postgres://"):
            return "postgresql+psycopg://" + value.removeprefix("postgres://")
        if value.startswith("postgresql://"):
            return "postgresql+psycopg://" + value.removeprefix("postgresql://")
        return value

    @model_validator(mode="after")
    def check_production(self):
        self.app_env = self.app_env.strip().lower()
        if self.wechat_mock_login and self.app_env not in ("development", "dev", "test", "local"):
            raise ValueError("仅本地开发和测试环境可开启模拟登录")
        if self.app_env in ("production", "prod"):
            self.app_env = "production"
            if not self.wechat_appid.strip() or not self.wechat_secret.strip():
                raise ValueError("正式环境必须配置微信凭据")
        if self.wechat_notifications:
            ids = {t.template_id for t in self.wechat_templates.values()}
            if not ids or len(ids) != len(self.wechat_templates) or self.wechat_mock_login:
                raise ValueError("推送须配置独立的微信模板并关闭模拟登录")
            if not self.wechat_appid or not self.wechat_secret:
                raise ValueError("缺少微信配置")
        return self

    @property
    def is_dev(self) -> bool:
        return self.app_env != "production"

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]


settings = get_settings()
