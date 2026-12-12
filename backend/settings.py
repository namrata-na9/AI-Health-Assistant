"""Validated runtime settings loaded from the shared workspace environment."""
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from pydantic import AnyHttpUrl, Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parents[1]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(ROOT / ".env", ROOT / ".env.local"),
        env_ignore_empty=True,
        extra="ignore",
        hide_input_in_errors=True,
    )

    groq_api_key: SecretStr | None = None
    stt_model: str | None = None
    llm_model: str | None = None
    tts_model: str | None = None
    cartesia_api_key: SecretStr | None = None
    cartesia_voice_id: str | None = None
    cartesia_model_id: Literal["sonic-3.6"] | None = None
    hercircle_dev_tts_provider: Literal["cartesia", "groq"] | None = None
    hercircle_playground_key: SecretStr | None = None
    supabase_url: AnyHttpUrl
    supabase_publishable_key: SecretStr
    hercircle_environment: str = "development"
    hercircle_cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"
    hercircle_request_timeout: float = Field(default=8, gt=0, le=30)

    @field_validator("supabase_url")
    @classmethod
    def validate_project_url(cls, url):
        if (url.scheme != "https" or url.username or url.password or url.path != "/"
                or url.query or url.fragment):
            raise ValueError("Expected an HTTPS Supabase project origin")
        return url

    @field_validator("hercircle_cors_origins")
    @classmethod
    def validate_origins(cls, value):
        for origin in value.split(","):
            parsed = urlsplit(origin.strip())
            if (parsed.scheme not in {"http", "https"} or not parsed.hostname
                    or parsed.path or parsed.query or parsed.fragment or parsed.username
                    or parsed.password or "*" in origin):
                raise ValueError("Expected a comma-separated list of exact frontend origins")
        return value

    @property
    def origins(self):
        return [origin.strip() for origin in self.hercircle_cors_origins.split(",")]
