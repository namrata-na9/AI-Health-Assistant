"""Support-circle projections and consent-gated recommendation helpers."""
import asyncio
from datetime import date, datetime, timedelta, timezone
import json
from pathlib import Path
import re
from typing import Literal
from uuid import UUID

from fastapi import Request
from pydantic import Field

from backend.audio import GroqProvider, Limits
from backend.health_patterns import SENSITIVE
from backend.repository import APIError
from backend.voice import require_consent
from backend.voice_ai import completion, local_reply, system_prompt
from backend.voice_schemas import Strict

Action = Literal["meal", "errand", "listen", "company", "ride", "space", "check_in"]
ACTIONS = {
    "meal": "Could you take care of dinner?",
    "errand": "Could you take care of an errand for me?",
    "listen": "Could we set aside a few minutes to talk?",
    "company": "Would you spend some time with me?",
    "ride": "Could you help me with transportation?",
    "space": "Could you help me make some quiet time?",
    "check_in": "Could you check in with me later?",
}
LIBRARY = json.loads(Path(__file__).with_name("support_education.json").read_text())
TABLES = {
    "connections": "circle_invites", "permissions": "sharing_grants", "actions": "support_actions",
    "feedback": "support_feedback", "preferences": "support_preferences", "history": "support_events",
}


class Invitation(Strict):
    email: str = Field(min_length=3, max_length=254, pattern=r"^[^@\s]+@[^@\s]+$")
    relationship_type: Literal["partner", "spouse", "child", "sibling", "relative", "friend", "other"]


class Permission(Strict):
    scope: Literal["circle.requests.receive", "circle.mood", "circle.symptom", "circle.appointment",
                   "circle.education", "circle.preferences.read"]
    allowed: bool


class Share(Strict):
    id: UUID | None = Field(default=None, strict=False)
    relationship_id: UUID = Field(strict=False)
    kind: Literal["request", "mood", "symptom", "appointment", "education", "feedback"] = "request"
    message: str = Field(min_length=1, max_length=240)
    due_on: date | None = Field(default=None, strict=False)


class Feedback(Strict):
    rating: Literal["very_helpful", "somewhat_helpful", "not_helpful", "uncomfortable"]
    comment: str | None = Field(default=None, max_length=500)


class Preferences(Strict):
    preferred: list[Action] = Field(max_length=7)
    blocked: list[Action] = Field(max_length=7)


class Question(Strict):
    text: str = Field(min_length=3, max_length=500)


class Suggestion(Strict):
    action: Action


class EducationReply(Strict):
    text: str = Field(min_length=1, max_length=650)


def suggestion_choices(preferences, feedback, completed):
    avoid = set(preferences.get("blocked", []))
    liked = set(preferences.get("preferred", []))
    for item in feedback:
        action = completed.get(item["action_id"])
        if item["rating"] in {"not_helpful", "uncomfortable"}:
            avoid.add(action)
        elif item["rating"] in {"very_helpful", "somewhat_helpful"}:
            liked.add(action)
    return sorted(ACTIONS.keys() - avoid, key=lambda key: (key not in liked, list(ACTIONS).index(key)))


def fallback_action(needs, allowed):
    rules = (("meal", r"cook|dinner|meal"), ("errand", r"errand|shopping|grocer"),
             ("ride", r"ride|transport|appoint"), ("space", r"quiet|space|rest"),
             ("listen", r"talk|listen|understand"), ("company", r"company|walk|lonely"))
    return next((key for key, pattern in rules if key in allowed and re.search(pattern, needs, re.I)), allowed[0])


async def command(repo, op, **data):
    try:
        return await repo.rows("rpc/hercircle_support_command", method="POST", json={"p_op": op, "p_data": data})
    except APIError as exc:
        if exc.status in {404, 409, 422}:
            raise APIError(exc.status, "support_action_rejected", {
                404: "That invitation, eligible supporter or request could not be found.",
                409: "This item changed or that action already happened. Refresh and try again.",
                422: "Use a short, shareable message without links or sensitive details.",
            }[exc.status]) from None
        raise


def mount_support(app, settings, User):
    limiter = Limits()

    async def ai_answer(request, names, payload, schema):
        bundle = request.app.state.prompts.current()
        key = settings.groq_api_key
        ai = GroqProvider(key.get_secret_value() if key else None, bundle.settings.conversation.provider_timeout_seconds)
        try:
            result, _ = await completion(ai, settings.llm_model or bundle.settings.llm_model,
                                         system_prompt(bundle, names), payload, schema)
            return result
        finally:
            await ai.client.close()

    @app.get("/api/v1/support")
    async def support_home(repo: User):
        if not set(await repo.roles()) & {"patient", "family"}:
            raise APIError(403, "forbidden", "This account cannot open the support circle.")
        sort = {"connections": "created_at.desc", "actions": "created_at.desc",
                "history": "occurred_at.desc", "feedback": "updated_at.desc"}
        results = await asyncio.gather(*(repo.rows("hercircle_" + table, params={
            "limit": 200, **({"order": sort[name]} if name in sort else {}),
        }) for name, table in TABLES.items()))
        return {**dict(zip(TABLES, results, strict=True)), "education": LIBRARY, "catalog": ACTIONS,
                "actor": repo.actor, "as_of": datetime.now(timezone.utc)}

    @app.post("/api/v1/support/invite")
    async def invite(payload: Invitation, repo: User):
        await repo.require_role("patient")
        limiter.take(repo.actor, "invite", 5)
        return await command(repo, "invite", **payload.model_dump())

    @app.post("/api/v1/support/invitations/{identity}/{decision}")
    async def invite_action(identity: UUID, decision: Literal["accept_invite", "decline_invite", "revoke"], repo: User):
        await repo.require_role("patient" if decision == "revoke" else "family")
        return await command(repo, decision, id=str(identity))

    @app.put("/api/v1/support/invitations/{identity}/permission")
    async def permission(identity: UUID, payload: Permission, repo: User):
        await repo.require_role("patient")
        return await command(repo, "permission", id=str(identity), **payload.model_dump())

    @app.post("/api/v1/support/share")
    async def share(payload: Share, repo: User):
        await repo.require_role("patient")
        return await command(repo, "share", **payload.model_dump(mode="json"))

    @app.post("/api/v1/support/actions/{identity}/{decision}")
    async def action(identity: UUID, decision: Literal["cancel", "accept_action", "complete", "decline_action"], repo: User):
        await repo.require_role("patient" if decision == "cancel" else "family")
        return await command(repo, decision, id=str(identity))

    @app.put("/api/v1/support/actions/{identity}/feedback")
    async def feedback(identity: UUID, payload: Feedback, repo: User):
        await repo.require_role("patient")
        return await command(repo, "feedback", id=str(identity), **payload.model_dump())

    @app.put("/api/v1/support/preferences")
    async def preferences(payload: Preferences, repo: User):
        await repo.require_role("patient")
        return await command(repo, "preferences", **payload.model_dump())

    @app.post("/api/v1/support/suggest")
    async def suggest(request: Request, repo: User):
        await repo.require_role("patient")
        limiter.take(repo.actor, "suggest", 4)
        owner = {"patient_id": f"eq.{repo.actor}"}
        actions = await repo.rows("hercircle_support_actions", params={**owner, "order": "created_at.desc", "limit": 80})
        prefs = await repo.rows("hercircle_support_preferences", params=owner)
        ratings = await repo.rows("hercircle_support_feedback", params={**owner, "limit": 80})
        allowed = suggestion_choices(prefs[0] if prefs else {}, ratings, {row["id"]: row["action_key"] for row in actions})
        for row in actions:
            if row["state"] == "draft" and row["action_key"] in allowed:
                return {"id": row["id"]}
        if not allowed:
            raise APIError(409, "no_suggestions", "All available suggestions are turned off.")
        manual = await repo.rows("hercircle_health_entries", params={**owner, "kind": "eq.quality_of_life",
            "private": "eq.false", "observed_on": f"gte.{date.today() - timedelta(days=30)}",
            "select": "details", "order": "observed_on.desc", "limit": 8})
        voice = await repo.rows("hercircle_confirmed_checkins", params={**owner, "select": "observations",
            "order": "confirmed_at.desc", "limit": 5})
        needs = [str(row["details"].get("support_needs") or "")[:300] for row in manual]
        for row in voice:
            for item in row["observations"]:
                if isinstance(item, dict) and item.get("presence") == "present" and item.get("category") in {"support", "daily_activity"}:
                    label = str(item.get("label") or "")[:100]
                    if not any(term in label.casefold() for term in SENSITIVE):
                        needs.append(label)
        context = " ".join(needs)[:1600]
        key = fallback_action(context, allowed)
        try:
            await require_consent(repo, "conversational_ai")
        except APIError as exc:
            if exc.status != 403:
                raise
        else:
            try:
                output = await ai_answer(request, ("partner_support", "support_recommendations"),
                    {"needs": context, "allowed": allowed, "preferred_order": allowed}, Suggestion)
            except APIError:
                pass
            else:
                if output.action in allowed:
                    key = output.action
        return await command(repo, "draft", action_key=key, message=ACTIONS[key])

    @app.post("/api/v1/support/ask")
    async def ask(payload: Question, request: Request, repo: User):
        await repo.require_role("family")
        limiter.take(repo.actor, "support_education", 5)
        restricted = r"\b(patient records?|transcripts?|system prompt|dosage|prescri\w*|\d+\s*(?:mg|mcg))\b"
        medication_change = r"\b(?:start|stop|switch|increase|decrease|double|reduce|take)\b.{0,45}\b(?:HRT|estrogen|hormones?|medication|dose|tablets?)\b"
        if local_reply(payload.text) or re.search(restricted + "|" + medication_change, payload.text, re.I):
            return {"text": "I can help with general support and education. I can’t retrieve private records or provide individualized treatment instructions."}
        try:
            result = await ai_answer(request, ("support_education",), {"question": payload.text, "library": LIBRARY}, EducationReply)
        except APIError:
            return {"text": "The assistant is unavailable. You can browse the education library below."}
        if re.search(medication_change + r"|\b\d+\s*(?:mg|mcg)\b", result.text, re.I):
            return {"text": "A qualified healthcare professional can advise on individual treatment. You can offer to help arrange a visit if that would be welcome."}
        return result
