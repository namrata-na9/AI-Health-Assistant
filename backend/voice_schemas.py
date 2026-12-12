"""Structured outputs and patient-reviewed check-in payloads."""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)


class TurnInput(Strict):
    text: str = Field(min_length=1, max_length=2000)
    source: Literal["typed", "reviewed_transcript"]

    @model_validator(mode="after")
    def bounded_bytes(self):
        if len(self.text.encode()) > 2800:
            raise ValueError("The response is too long for this check-in.")
        return self


class Reply(Strict):
    text: str = Field(min_length=1, max_length=500)
    disposition: Literal["ordinary", "urgent", "restricted"]


class CheckinReply(Reply):
    step: Literal["severity", "frequency", "anything_else", "follow_up", "review"]
    focus_quote: str | None = Field(max_length=60)


class Observation(Strict):
    category: Literal["symptom", "cycle", "sleep", "mood", "cognition", "treatment", "daily_activity",
                      "work", "relationships", "support"]
    label: str = Field(min_length=1, max_length=100)
    presence: Literal["present", "absent", "unknown"]
    timing: Literal["current", "historical", "unknown"]
    frequency: str | None = Field(max_length=120)
    severity: int | None = Field(ge=0, le=100)
    severity_scale: str | None = Field(max_length=30)
    # How much it bothers her, inferred from her words: 0 not at all, 1 a little, 2 some, 3 a lot,
    # 4 extremely. Null when her words don't make it clear (never guessed).
    bother: int | None = Field(ge=0, le=4)
    duration: str | None = Field(max_length=120)
    onset: str | None = Field(max_length=120)
    details: str | None = Field(max_length=500)
    evidence: str | None = Field(max_length=500)
    turn_id: str | None = Field(max_length=36)

    @model_validator(mode="after")
    def validate_scale(self):
        if self.severity_scale == "0-10" and self.severity is not None and self.severity > 10:
            raise ValueError("Severity exceeds the stated scale.")
        return self


class Extraction(Strict):
    observations: list[Observation] = Field(max_length=24)


class Confirmation(Strict):
    version: int = Field(ge=1)
    observations: list[Observation] = Field(min_length=1, max_length=24)


class PlaygroundInput(Strict):
    prompt: str = Field(max_length=80)
    override: str | None = Field(default=None, max_length=5000)
    text: str = Field(min_length=1, max_length=1500)
    history: str = Field(default="", max_length=1500)
