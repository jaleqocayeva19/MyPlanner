from functools import lru_cache
from pathlib import Path
from typing import Literal
from uuid import UUID

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=Path(__file__).resolve().parents[1] / ".env",
        env_file_encoding="utf-8",
        env_ignore_empty=True,
        extra="ignore",
        populate_by_name=True,
    )

    gemini_api_key: SecretStr | None = Field(default=None, validation_alias="GEMINI_API_KEY")
    openai_api_key: SecretStr | None = Field(default=None, validation_alias="OPENAI_API_KEY")
    supabase_url: str | None = Field(default=None, validation_alias="SUPABASE_URL")
    supabase_service_key: SecretStr | None = Field(default=None, validation_alias="SUPABASE_SERVICE_KEY")
    telegram_bot_token: SecretStr | None = Field(default=None, validation_alias="TELEGRAM_BOT_TOKEN")
    telegram_enabled: bool = Field(default=False, validation_alias="TELEGRAM_ENABLED")
    telegram_auto_briefings_enabled: bool = Field(
        default=False,
        validation_alias="TELEGRAM_AUTO_BRIEFINGS_ENABLED",
    )
    gmail_enabled: bool = Field(default=False, validation_alias="GMAIL_ENABLED")
    gmail_client_id: str | None = Field(default=None, validation_alias="GMAIL_CLIENT_ID")
    gmail_client_secret: SecretStr | None = Field(default=None, validation_alias="GMAIL_CLIENT_SECRET")
    gmail_redirect_uri: str | None = Field(default=None, validation_alias="GMAIL_REDIRECT_URI")
    document_generation_enabled: bool = Field(
        default=False,
        validation_alias="DOCUMENT_GENERATION_ENABLED",
    )
    frontend_origin: str = Field(
        default="http://localhost:5173",
        validation_alias="FRONTEND_ORIGIN",
    )

    app_env: Literal["development", "test", "production"] = Field(
        default="development",
        validation_alias="APP_ENV",
    )
    allow_dev_user: bool = Field(default=False, validation_alias="ALLOW_DEV_USER")
    dev_user_id: UUID | None = Field(default=None, validation_alias="DEV_USER_ID")
    ai_provider: Literal["auto", "openai", "gemini"] = Field(
        default="auto",
        validation_alias="AI_PROVIDER",
    )

    openai_fast_model: str = Field(default="gpt-4o-mini", validation_alias="OPENAI_FAST_MODEL")
    openai_strong_model: str = Field(default="gpt-4o", validation_alias="OPENAI_STRONG_MODEL")
    gemini_fast_model: str = Field(default="gemini-2.5-flash", validation_alias="GEMINI_FAST_MODEL")
    gemini_strong_model: str = Field(default="gemini-2.5-pro", validation_alias="GEMINI_STRONG_MODEL")

    usd_to_azn: float = Field(default=1.70, gt=0, validation_alias="USD_TO_AZN")
    openai_fast_input_usd_per_million: float = Field(default=0.15, ge=0, validation_alias="OPENAI_FAST_INPUT_USD_PER_MILLION")
    openai_fast_output_usd_per_million: float = Field(default=0.60, ge=0, validation_alias="OPENAI_FAST_OUTPUT_USD_PER_MILLION")
    openai_strong_input_usd_per_million: float = Field(default=2.50, ge=0, validation_alias="OPENAI_STRONG_INPUT_USD_PER_MILLION")
    openai_strong_output_usd_per_million: float = Field(default=10.00, ge=0, validation_alias="OPENAI_STRONG_OUTPUT_USD_PER_MILLION")
    gemini_fast_input_usd_per_million: float = Field(default=0.30, ge=0, validation_alias="GEMINI_FAST_INPUT_USD_PER_MILLION")
    gemini_fast_output_usd_per_million: float = Field(default=2.50, ge=0, validation_alias="GEMINI_FAST_OUTPUT_USD_PER_MILLION")
    gemini_strong_input_usd_per_million: float = Field(default=1.25, ge=0, validation_alias="GEMINI_STRONG_INPUT_USD_PER_MILLION")
    gemini_strong_output_usd_per_million: float = Field(default=10.00, ge=0, validation_alias="GEMINI_STRONG_OUTPUT_USD_PER_MILLION")


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
