"""Load and version a coherent bundle of system prompts."""
from dataclasses import dataclass
from hashlib import sha256
from pathlib import Path
from threading import Lock
from types import MappingProxyType
from typing import Literal, Mapping
import logging

from pydantic import BaseModel, ConfigDict, Field
import yaml

PROMPT_NAMES = ("conversation", "extraction", "safety", "partner_support", "clinical_summary",
                "base_system", "voice_companion", "daily_checkin", "onboarding",
                "symptom_extraction", "conversation_summary", "safety_guidelines", "health_insights", "checkin_lines",
                "support_recommendations", "support_education", "supporter_summary", "supporter_assistant")
SCHEMA_VERSION = 1
CHECKIN_STEPS = frozenset({"symptoms", "severity", "frequency", "anything_else", "pause_offer", "pause_yes", "pause_no",
                           "follow_up", "review"})


def checkin_lines(markdown: str) -> dict[str, tuple[str, ...]]:
    lines: dict[str, list[str]] = {}
    stage = ""
    for raw in markdown.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith("## "):
            stage = line.removeprefix("## ")
            if stage not in CHECKIN_STEPS or stage in lines:
                raise ValueError("Unknown or duplicate check-in stage.")
            lines[stage] = []
        elif stage and len(line) <= 185 and not line.startswith("["):
            lines[stage].append(line)
        else:
            raise ValueError("Invalid check-in line.")
    if lines.keys() != CHECKIN_STEPS or not all(lines.values()):
        raise ValueError("Every check-in stage needs a line.")
    return {name: tuple(variants) for name, variants in lines.items()}
logger = logging.getLogger(__name__)


class ConversationSettings(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    max_audio_seconds: int = Field(gt=0)
    max_audio_bytes: int = Field(gt=0)
    max_input_tokens: int = Field(gt=0)
    recent_turns: int = Field(ge=0)
    recent_confirmed_records: int = Field(ge=0)
    max_tts_characters: int = Field(gt=0, le=200)
    provider_timeout_seconds: int = Field(gt=0)
    stt_requests_per_minute: int = Field(gt=0)
    turns_per_minute: int = Field(gt=0)
    tts_requests_per_minute: int = Field(gt=0)
    # How many plain-words "how much did it get in the way?" questions per check-in (0 = never)
    clarify_questions_max: int = Field(default=1, ge=0)
    # Ask "how often?" when she doesn't say; off: frequency is only recorded when she mentions it
    ask_frequency: bool = False
    # Offer to stop and pick up later when she says she's tired, sleepy or needs to go
    offer_pause: bool = True
    close_after_anything_else: bool = True
    min_questions: int = Field(default=3, ge=0)
    max_questions: int = Field(default=10, ge=1)


class AISettings(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    version: int = Field(gt=0)
    stt_model: str = Field(min_length=1)
    llm_model: str = Field(min_length=1)
    tts_provider: Literal["cartesia", "groq"] = "cartesia"
    cartesia_model: Literal["sonic-3.6"] = "sonic-3.6"
    cartesia_first_audio_timeout_seconds: float = Field(default=5, gt=0, le=25)
    tts_model: str = Field(min_length=1)
    voice: str = Field(min_length=1)
    conversation: ConversationSettings


@dataclass(frozen=True)
class Prompt:
    text: str
    version: str
    sha256: str


@dataclass(frozen=True)
class PromptBundle:
    prompts: Mapping[str, Prompt]
    settings: AISettings
    settings_hash: str
    schema_version: int = SCHEMA_VERSION


class PromptManager:
    def __init__(self, directory: Path, config: Path, *, hot_reload: bool):
        self.paths = {name: directory / f"{name}.md" for name in PROMPT_NAMES}
        self.config = config
        self.hot_reload = hot_reload
        self.lock = Lock()
        self.signature = self._signature()
        self.bundle = self._load()

    def _signature(self):
        return tuple(path.stat().st_mtime_ns for path in (*self.paths.values(), self.config))

    def _load(self):
        prompts = {}
        for name, path in self.paths.items():
            raw = path.read_bytes()
            first, _, body = raw.decode("utf-8").partition("\n")
            version = first.removeprefix("<!-- version: ").removesuffix(" -->")
            if first != f"<!-- version: {version} -->" or not version.strip() or not body.strip():
                raise ValueError(f"Invalid prompt version or body for {name}")
            prompts[name] = Prompt(body.strip(), version, sha256(raw).hexdigest())
        checkin_lines(prompts["checkin_lines"].text)
        raw_config = self.config.read_bytes()
        settings = AISettings.model_validate(yaml.safe_load(raw_config))
        return PromptBundle(MappingProxyType(prompts), settings, sha256(raw_config).hexdigest())

    def current(self):
        if not self.hot_reload:
            return self.bundle
        with self.lock:
            try:
                signature = self._signature()
                if signature != self.signature:
                    bundle = self._load()
                    if signature == self._signature():
                        self.bundle, self.signature = bundle, signature
            except (OSError, ValueError, yaml.YAMLError):
                logger.warning("Prompt reload failed. Keeping the previous valid bundle.")
            return self.bundle


def render_template(text: str, variables: Mapping[str, str]) -> str:
    """Replace named placeholders once. Supplied values are never rendered again."""
    import re

    def substitute(match):
        name = match.group(1)
        if name not in variables:
            raise ValueError(f"Missing prompt variable: {name}")
        return variables[name]

    return re.sub(r"\{\{([a-z_][a-z_0-9]*)\}\}", substitute, text)
