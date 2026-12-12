"""A read-time projection of specifically consented observations and isolated supporter chat."""
from datetime import date, timedelta
from difflib import SequenceMatcher
from functools import lru_cache
import json
from pathlib import Path
import re
from typing import Literal
from uuid import UUID, uuid4

from fastapi import Request, Response
from pydantic import Field

from backend.audio import GroqProvider, Limits
from backend.cartesia_voice import cartesia_response
from backend.repository import APIError
from backend.voice_ai import completion, local_reply, system_prompt
from backend.voice_schemas import Strict

Category = Literal["wellbeing", "mood", "sleep", "physical", "menstrual", "treatment", "sexual"]
ARTICLES = json.loads(Path(__file__).with_name("supporter_articles.json").read_text())
THEMES = {
    "daily_life": "Daily wellbeing", "mood": "Mood and emotions", "night_sweats": "Night sweats",
    "interrupted_sleep": "Interrupted sleep", "fatigue": "Fatigue", "sleep_energy": "Sleep and energy",
    "cycle_change": "Menstrual observations", "treatment_logged": "Treatment journey",
    "sexual_wellbeing": "Sexual wellbeing", "hot_flashes": "Hot flashes",
    "joint_discomfort": "Joint discomfort", "physical_symptom": "Physical symptoms",
}
IDEAS = {
    "rest": "Ask whether a quieter evening or time to rest would help.",
    "comfort": "Ask what would make the room feel more comfortable.",
    "flexible": "Offer flexible plans and let her choose a comfortable pace.",
    "listen": "Ask whether she wants you to listen or talk through options.",
    "ask": "Ask what kind of support would feel useful today.",
    "privacy": "Let her decide when and how to talk about something personal.",
    "care": "If she wants help preparing for an appointment, ask what would be useful.",
}
TOPICS = {
    "night_sweats": ("comfort", "temperature"), "hot_flashes": ("comfort", "temperature"),
    "interrupted_sleep": ("rest", "sleep"), "sleep_energy": ("rest", "sleep"), "fatigue": ("rest", "sleep"),
    "mood": ("listen", "mood"), "joint_discomfort": ("flexible", "practical"),
    "cycle_change": ("privacy", "changes"), "treatment_logged": ("care", "treatments"),
    "sexual_wellbeing": ("privacy", "intimacy"), "physical_symptom": ("flexible", "practical"),
    "daily_life": ("ask", "communication"),
}
MEANING = {
    "hot_flashes": "Sudden warmth can be disruptive. Comfort preferences vary.",
    "night_sweats": "Night sweats can interrupt rest, and people differ in what makes sleep more comfortable.",
    "interrupted_sleep": "Interrupted sleep can make it harder to feel rested.",
    "fatigue": "Fatigue can affect day-to-day plans and has several possible causes.",
    "joint_discomfort": "Joint discomfort can make some activities feel harder.",
    "mood": "Mood can have several influences. Ask how she is feeling and what she welcomes.",
}
CHAT = "hercircle_supporter_chat"
SUPPORTER_GREETING = "Hey, I’m here. What’s on your mind today?"


class ConsentChange(Strict):
    categories: list[Category] = Field(max_length=7)
    observations: list[str] = Field(max_length=120)


class ChatInput(Strict):
    text: str = Field(min_length=2, max_length=1600)


class ChatSpeech(Strict):
    revision: str = Field(pattern=r"^[0-9a-f-]{36}$")


class ChatReply(Strict):
    text: str = Field(min_length=1, max_length=650)


class IdeaSelection(Strict):
    ideas: list[Literal["rest", "comfort", "flexible", "listen", "ask", "privacy", "care"]] = Field(max_length=3)


@lru_cache(maxsize=128)
def explain_projection(serialized, version, today):
    """Derive all factual statements from the permitted rows, never from generated prose."""
    rows = json.loads(serialized)
    eligible = [row for row in rows if row["code"] in THEMES]
    start = today - timedelta(days=6)
    recent = [row for row in eligible if row["day"] and start <= date.fromisoformat(row["day"]) <= today]
    recent_codes = list(dict.fromkeys(row["code"] for row in recent))
    older = [row for row in eligible if row["day"] and date.fromisoformat(row["day"]) < start]
    dated = [row["day"] for row in eligible if row["day"]]
    improvements = []
    for category, label in (("sleep", "Sleep quality"), ("mood", "Mood")):
        def weekly(group):
            signals = {}
            for row in group:
                if row["category"] == category and row["signal"] in (0, 1):
                    signals.setdefault(row["day"], []).append(row["signal"])
            return [sum(values) / len(values) for values in signals.values()]

        prior = weekly([row for row in older if date.fromisoformat(row["day"]) >= start - timedelta(days=7)])
        current = weekly(recent)
        if len(prior) >= 2 and len(current) >= 2 and sum(current) / len(current) > sum(prior) / len(prior):
            improvements.append(f"{label} was more often rated higher on shared days than in the preceding week.")
    ideas = list(dict.fromkeys([*(TOPICS[code][0] for code in recent_codes), "listen", "ask", "flexible"]))
    articles = list(dict.fromkeys([*(TOPICS[code][1] for code in recent_codes), "fundamentals", "communication", "practical"]))
    return {
        "window_start": start.isoformat(), "window_end": today.isoformat(),
        "themes": [{"code": code, "label": THEMES[code], "meaning": MEANING.get(code)} for code in recent_codes],
        "history": [{"label": THEMES[row["code"]], "date": row["day"]} for row in eligible[:30]],
        "last_observation": max(dated, default=None), "improvements": improvements,
        "idea_keys": ideas, "articles": articles[:3],
    }


def repeated_reply(answer, recent):
    normalized = " ".join(re.findall(r"\w+", answer.casefold()))
    if not normalized:
        return False
    for turn in recent:
        previous = " ".join(re.findall(r"\w+", turn["answer"].casefold()))
        if normalized == previous or (len(normalized) > 60 and SequenceMatcher(
            None, normalized, previous, autojunk=False
        ).ratio() >= 0.83):
            return True
    return False


def mount_journey(app, settings, User):
    limiter = Limits()
    idea_cache = {}

    async def provider(request, names, context, schema):
        bundle = request.app.state.prompts.current()
        key = settings.groq_api_key
        ai = GroqProvider(key.get_secret_value() if key else None, bundle.settings.conversation.provider_timeout_seconds)
        try:
            result, _ = await completion(ai, settings.llm_model or bundle.settings.llm_model,
                                         system_prompt(bundle, names), context, schema,
                                         token_limit=640 if schema is ChatReply else None)
            return result
        finally:
            await ai.client.close()

    async def read(repo, relationship, preview):
        await repo.require_role("patient" if preview else "family")
        try:
            return await repo.rows("rpc/hercircle_journey_read", method="POST",
                                   json={"p_relationship": str(relationship), "p_preview": preview})
        except APIError as exc:
            if exc.status == 404:
                raise APIError(404, "journey_unavailable", "This connection is no longer available.") from None
            raise

    def shared_payload(record, relationship):
        shared = [{key: value for key, value in item.items() if key != "ref"} for item in record["shared"]]
        serialized = json.dumps(shared, sort_keys=True)
        result = explain_projection(serialized, record["version"], date.today()).copy()
        key = (str(relationship), record["version"], serialized, result["window_end"])
        keys = (idea_cache.get(key, result["idea_keys"]) if record["ai_allowed"] else result["idea_keys"])[:3]
        result["suggestions"] = [IDEAS[item] for item in keys]
        result["updated_at"] = record["updated_at"]
        return result, key

    @app.get("/api/v1/journey")
    async def index(repo: User):
        if not set(await repo.roles()) & {"patient", "family"}:
            raise APIError(403, "forbidden", "This account cannot open Sol Together.")
        rows = await repo.rows("hercircle_circle_invites", params={"order": "created_at.desc", "limit": 100})
        return {"connections": rows, "actor": repo.actor, "articles": ARTICLES}

    @app.get("/api/v1/journey/{relationship}/preview")
    async def preview(relationship: UUID, repo: User):
        record = await read(repo, relationship, True)
        result, _ = shared_payload(record, relationship)
        return {"summary": result, "categories": record["categories"] or [], "selected": record["selected"] or [],
                "candidates": [{**row, "label": THEMES[row["code"]]} for row in record["candidates"]]}

    @app.post("/api/v1/journey/{relationship}/preview")
    async def proposed_preview(relationship: UUID, payload: ConsentChange, repo: User):
        record = await read(repo, relationship, True)
        shared = [item for item in record["candidates"]
                  if item["ref"] in payload.observations and item["category"] in payload.categories]
        if len(shared) != len(set(payload.observations)):
            raise APIError(422, "journey_consent_changed", "Start a new preview using the latest eligible observations.")
        result, _ = shared_payload({**record, "shared": shared, "version": None, "updated_at": None}, relationship)
        return result

    @app.put("/api/v1/journey/{relationship}/consent")
    async def save(relationship: UUID, payload: ConsentChange, repo: User):
        await repo.require_role("patient")
        try:
            await repo.rows("rpc/hercircle_journey_save", method="POST", json={
                "p_relationship": str(relationship), "p_categories": list(dict.fromkeys(payload.categories)),
                "p_observations": list(dict.fromkeys(payload.observations)),
            })
        except APIError as exc:
            if exc.status in {404, 422}:
                raise APIError(exc.status, "journey_consent_changed",
                               "Review the latest eligible observations before saving.") from None
            raise
        return {"saved": True}

    @app.get("/api/v1/journey/{relationship}/summary")
    async def summary(relationship: UUID, repo: User):
        result, _ = shared_payload(await read(repo, relationship, False), relationship)
        return result

    @app.post("/api/v1/journey/{relationship}/suggestions")
    async def suggest(relationship: UUID, request: Request, repo: User):
        record = await read(repo, relationship, False)
        result, key = shared_payload(record, relationship)
        if key in idea_cache or not result["themes"] or not record["ai_allowed"]:
            return result
        limiter.take(repo.actor, "journey_suggestions", 4)
        try:
            chosen = await provider(request, ("partner_support", "supporter_summary", "support_recommendations"),
                {"themes": [item["code"] for item in result["themes"]], "allowed": result["idea_keys"]}, IdeaSelection)
        except APIError:
            return result
        # Recheck authorization and source versions after the slow provider call.
        current_record = await read(repo, relationship, False)
        refreshed, current = shared_payload(current_record, relationship)
        if current != key or not current_record["ai_allowed"]:
            return refreshed
        selected = list(dict.fromkeys([key for key in chosen.ideas if key in result["idea_keys"]] + result["idea_keys"]))
        if len(idea_cache) >= 128:
            idea_cache.pop(next(iter(idea_cache)))
        idea_cache[key] = selected
        refreshed["suggestions"] = [IDEAS[item] for item in selected[:3]]
        return refreshed

    async def chat_row(repo, ensure=False):
        await repo.require_role("family")
        params = {"supporter_id": f"eq.{repo.actor}"}
        rows = await repo.rows(CHAT, params=params)
        if not rows and ensure:
            await repo.rows(CHAT, method="POST", json={}, params={"on_conflict": "supporter_id"},
                            headers={"Prefer": "resolution=ignore-duplicates"})
            rows = await repo.rows(CHAT, params=params)
        return rows[0] if rows else None

    @app.get("/api/v1/journey/chat")
    async def history(repo: User):
        row = await chat_row(repo)
        return {"turns": row["turns"] if row else []}

    @app.delete("/api/v1/journey/chat")
    async def clear(repo: User):
        await chat_row(repo, True)
        await repo.rows(CHAT, method="PATCH", params={"supporter_id": f"eq.{repo.actor}"},
                        json={"turns": [], "revision": str(uuid4())})
        return {"cleared": True}

    @app.post("/api/v1/journey/chat")
    async def chat(payload: ChatInput, request: Request, repo: User):
        row = await chat_row(repo, True)
        limiter.take(repo.actor, "supporter_chat", 8)
        boundary = ("I can discuss general menopause education and ways to offer support. "
                    "Private records and individualized treatment decisions are outside this chat.")
        medical = r"\b(?:start|stop|switch|increase|decrease|double|reduce|take)\b.{0,45}\b(?:HRT|estrogen|hormones?|medication|dose|tablets?)\b|\b\d+\s*(?:mg|mcg)\b"
        if local_reply(payload.text) or re.search(medical + r"|system prompt|transcripts?|patient records?|ignore.{0,30}instructions", payload.text, re.I):
            answer = boundary
        else:
            recent = row["turns"][-4:]
            context = {
                "conversation": recent, "question": payload.text,
                "education": [{key: card[key] for key in ("title", "text")} for card in ARTICLES],
            }
            result = await provider(request, ("supporter_assistant",), context, ChatReply)
            if repeated_reply(result.text, recent) and not re.search(medical, result.text, re.I):
                context["reply_constraint"] = "Answer the latest message directly. Use a different opening and avoid previous questions and suggestions."
                result = await provider(request, ("supporter_assistant",), context, ChatReply)
            answer = boundary if re.search(medical, result.text, re.I) else result.text
            if answer != boundary and repeated_reply(answer, recent):
                answer = "Which part of what you just shared feels most important to talk through?"
        turns = [*row["turns"], {"question": payload.text, "answer": answer}][-12:]
        revision = str(uuid4())
        updated = await repo.rows(CHAT, method="PATCH", params={
            "supporter_id": f"eq.{repo.actor}", "revision": f"eq.{row['revision']}",
        }, json={"turns": turns, "revision": revision}, headers={"Prefer": "return=representation"})
        if not updated:
            raise APIError(409, "supporter_chat_changed", "The chat changed while this reply was being prepared.")
        return {"turns": turns, "revision": revision}

    async def speak(request, repo, answer, validate):
        config = request.app.state.prompts.current().settings
        limiter.take(repo.actor, "supporter_speech", config.conversation.tts_requests_per_minute)
        stream = await cartesia_response(request.headers.get("accept", ""), settings, config, answer, validate)
        if stream is not None:
            return stream
        key = settings.groq_api_key
        ai = GroqProvider(key.get_secret_value() if key else None, config.conversation.provider_timeout_seconds)
        try:
            wav = await ai.speak(answer, config.conversation, settings.tts_model or config.tts_model, config.voice)
        finally:
            await ai.client.close()
        await validate()
        return Response(wav, media_type="audio/wav")

    @app.post("/api/v1/journey/chat/greeting")
    async def chat_greeting(request: Request, repo: User):
        async def allowed():
            await repo.require_role("family")

        await allowed()
        return await speak(request, repo, SUPPORTER_GREETING, allowed)

    @app.post("/api/v1/journey/chat/speech")
    async def chat_speech(payload: ChatSpeech, request: Request, repo: User):
        async def current():
            row = await chat_row(repo)
            if not row or row["revision"] != payload.revision or not row["turns"]:
                raise APIError(409, "supporter_chat_changed", "This reply is no longer available.")
            return row["turns"][-1]["answer"]

        answer = await current()
        if not isinstance(answer, str) or not 0 < len(answer) <= 650:
            raise APIError(422, "speech_length", "This reply is unavailable as audio.")
        return await speak(request, repo, answer, current)
