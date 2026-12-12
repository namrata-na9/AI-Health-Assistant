"""Optional, unit-aware patient tracking fields."""
from datetime import date
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

Kind = Literal["mood", "period", "sleep", "symptom", "treatment", "lab", "quality_of_life"]
Module = Literal["mind-mood", "cycle-hormones", "sleep-energy", "physical-health", "treatments-labs", "support-quality"]
MODULE_KINDS = {
    "mind-mood": {"mood"}, "cycle-hormones": {"period", "lab"}, "sleep-energy": {"sleep"},
    "physical-health": {"symptom"}, "treatments-labs": {"treatment", "lab"},
    "support-quality": {"quality_of_life"},
}


class Details(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, allow_inf_nan=False)
    notes: str | None = Field(default=None, max_length=500)


class Mood(Details):
    mood: int | None = Field(default=None, ge=0, le=10)
    anxiety: int | None = Field(default=None, ge=0, le=10)
    irritability: int | None = Field(default=None, ge=0, le=10)
    stress: int | None = Field(default=None, ge=0, le=10)
    brain_fog: int | None = Field(default=None, ge=0, le=10)
    concentration: int | None = Field(default=None, ge=0, le=10)
    impact: str | None = Field(default=None, max_length=300)


class DatedDetails(Details):
    start_on: date | None = None
    end_on: date | None = None

    @model_validator(mode="after")
    def date_order(self):
        if self.start_on and self.end_on and self.end_on < self.start_on:
            raise ValueError("End date must be on or after start date.")
        return self


class Period(DatedDetails):
    flow: Literal["light", "moderate", "heavy"] | None = None
    spotting: bool | None = None
    irregular: bool | None = None


class Sleep(Details):
    hours: float | None = Field(default=None, ge=0, le=24)
    quality: int | None = Field(default=None, ge=0, le=10)
    interruptions: int | None = Field(default=None, ge=0, le=100)
    insomnia: bool | None = None
    night_sweats: bool | None = None
    fatigue: int | None = Field(default=None, ge=0, le=10)
    energy: int | None = Field(default=None, ge=0, le=10)
    impact: str | None = Field(default=None, max_length=300)


class SymptomDetails(Details):
    domain: Literal["general", "sexual", "urinary"] | None = None
    eligible_sexual_summary: bool | None = None
    severity: int | None = Field(default=None, ge=0, le=10)
    frequency: str | None = Field(default=None, max_length=120)
    duration: str | None = Field(default=None, max_length=120)
    impact: str | None = Field(default=None, max_length=300)


class Treatment(DatedDetails):
    # Dates belong to the treatment itself, not the day a note was logged.
    dosage: str | None = Field(default=None, max_length=80)
    route: str | None = Field(default=None, max_length=80)
    frequency: str | None = Field(default=None, max_length=80)
    side_effects: str | None = Field(default=None, max_length=300)
    experience: str | None = Field(default=None, max_length=300)


class Lab(Details):
    category: Literal["hormonal", "thyroid", "nutritional", "metabolic", "other"] | None = None
    value: float | None = None
    unit: str | None = Field(default=None, min_length=1, max_length=32)
    reference_low: float | None = None
    reference_high: float | None = None
    reference_text: str | None = Field(default=None, max_length=120)
    lab_source: str | None = Field(default=None, max_length=120)

    @model_validator(mode="after")
    def range_order(self):
        if self.reference_low is not None and self.reference_high is not None and self.reference_low > self.reference_high:
            raise ValueError("Reference minimum must not exceed maximum.")
        if any(value is not None for value in (self.value, self.reference_low, self.reference_high)) and not self.unit:
            raise ValueError("Provide the laboratory unit with numerical results or limits.")
        return self


class Quality(Details):
    work: str | None = Field(default=None, max_length=300)
    relationships: str | None = Field(default=None, max_length=300)
    daily_activities: str | None = Field(default=None, max_length=300)
    support_needs: str | None = Field(default=None, max_length=300)
    perceived_support: int | None = Field(default=None, ge=0, le=10)


DETAILS = {"mood": Mood, "period": Period, "sleep": Sleep, "symptom": SymptomDetails,
           "treatment": Treatment, "lab": Lab, "quality_of_life": Quality}


class EntryFields(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    observed_on: date
    label: str = Field(min_length=1, max_length=100)
    details: dict = Field(default_factory=dict)
    private: bool = False


class EntryInput(EntryFields):
    id: UUID | None = None
    kind: Kind

    @model_validator(mode="after")
    def details_by_kind(self):
        validated = DETAILS[self.kind].model_validate(self.details)
        self.details = validated.model_dump(mode="json", exclude_none=True)
        if self.kind == "symptom":
            domain = self.details.get("domain")
            if domain != "sexual":
                self.details.pop("eligible_sexual_summary", None)
            if domain == "urinary" or (domain == "sexual" and not self.details.get("eligible_sexual_summary")):
                self.private = True
        return self


class EntryUpdate(EntryFields):
    version: int = Field(ge=1)


class ImportInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    format: Literal["csv", "xml"]
    content: str = Field(min_length=1, max_length=100_000)


class ExplainInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    pattern_id: str = Field(min_length=1, max_length=64)
