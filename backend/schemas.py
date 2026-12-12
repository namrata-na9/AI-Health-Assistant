"""Phase 1 API contracts."""
from datetime import date, datetime
from typing import Literal
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, Field, field_validator

Role = Literal["patient", "family", "clinician", "employer"]
LifeStage = Literal["perimenopause", "menopause", "postmenopause", "unsure"]
Purpose = Literal["voice_processing", "conversational_ai", "confirmed_history_context"]


class ProfileInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    preferred_name: str = Field(min_length=1, max_length=80)
    timezone: str = Field(min_length=1, max_length=80)
    life_stage: LifeStage | None = None

    @field_validator("timezone")
    @classmethod
    def timezone_exists(cls, value):
        try:
            ZoneInfo(value)
        except (ValueError, ZoneInfoNotFoundError):
            raise ValueError("Expected an IANA timezone") from None
        return value


class Profile(ProfileInput):
    id: UUID


class Membership(BaseModel):
    workspace_id: UUID
    workspace_kind: Literal["clinic", "employer_demo"]
    role: Role


class ConsentInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    granted: bool = Field(strict=True)
    policy_version: Literal["demo-v1"]


class Consent(ConsentInput):
    purpose: Purpose
    changed_at: datetime


class Me(BaseModel):
    profile: Profile | None
    roles: list[Role]
    workspaces: list[Membership]
    consents: list[Consent]


class Symptom(BaseModel):
    id: UUID
    symptom_code: str
    occurred_on: date | None
    severity: int | None
    confirmed_at: datetime
