"""Clinical access and report delivery based on current patient authorization."""
import asyncio
from collections import OrderedDict, defaultdict
from datetime import date, datetime, timedelta, timezone
from hashlib import sha256
import json
from typing import Literal, get_args
from uuid import UUID

from fastapi import Query, Request, Response
from pydantic import Field, ValidationError

from backend.audio import GroqProvider, Limits
from backend.clinical_pdf import render_pdf
from backend.health_dashboard import normalize
from backend.health_models import EntryInput
from backend.health_patterns import build_patterns, cycle_summary, verified_wording, voice_entries
from backend.repository import APIError
from backend.voice_ai import completion, system_prompt
from backend.voice_schemas import Strict

Section = Literal["mood", "period", "sleep", "symptom", "treatment", "lab", "quality_of_life"]
Scope = Literal["profile", "mood", "period", "sleep", "symptom", "treatment", "lab", "quality_of_life", "reports", "brief_ai"]
TOPICS = {
    "mood": "Mood, attention and daily functioning", "period": "Bleeding and cycle changes",
    "sleep": "Sleep disruptions and energy", "symptom": "Symptoms and their day-to-day pattern",
    "treatment": "Treatment experience and reported side effects", "lab": "Laboratory results and patient questions",
    "quality_of_life": "Impact on daily activities",
}


class Invite(Strict):
    workspace_id: UUID = Field(strict=False)
    email: str = Field(min_length=3, max_length=254, pattern=r"^[^@\s]+@[^@\s]+$")


class Practice(Strict):
    name: str = Field(min_length=1, max_length=120)


class Sharing(Strict):
    scopes: list[Scope] = Field(max_length=len(get_args(Scope)))
    appointment_on: date | None = Field(default=None, strict=False)


class BriefSelection(Strict):
    source_ids: list[str] = Field(max_length=6)
    topics: list[Section] = Field(max_length=4)


async def rpc(repo, name, **payload):
    try:
        return await repo.rows(f"rpc/hercircle_clinical_{name}", method="POST", json=payload)
    except APIError as exc:
        if exc.status in {404, 409, 422}:
            raise APIError(exc.status, "clinical_request_unavailable", {
                404: "This patient, invitation or sharing connection is unavailable.",
                409: "This connection already exists or changed. Refresh and try again.",
                422: "Check the selected clinical sharing options.",
            }[exc.status]) from None
        raise


def clinical_snapshot(record):
    scopes = set(record["scopes"])
    manual = []
    for row in record["entries"]:
        try:
            entry = EntryInput.model_validate({key: row[key] for key in ("kind", "label", "observed_on", "details")})
        except (KeyError, ValidationError):
            continue
        reportable = normalize(entry)
        if not reportable["private"] and reportable["kind"] in scopes:
            manual.append({**row, **reportable, "version": None})
    voice = [row for row in voice_entries(record["voice"]) if not row["private"] and row["kind"] in scopes]
    rows = sorted([*manual, *voice], key=lambda item: (item["observed_on"] or item["created_at"][:10], item["id"]), reverse=True)
    patterns = build_patterns(rows, date.fromisoformat(record["window_end"]))
    patterns = [{**pattern, "description": verified_wording(pattern)[1]} for pattern in patterns]
    return {key: value for key, value in record.items() if key != "voice"} | {
        "entries": rows, "patterns": patterns, "cycle_intervals": cycle_summary(rows),
        "last_checkin": max((row["created_at"] for row in voice), default=None),
    }


def make_brief(snapshot, selection=None):
    rows = snapshot["entries"]
    by_id = {item["id"]: item for item in rows}
    kinds = {row["kind"] for row in rows}
    covered = set()
    defaults = []
    for item in rows:
        if item["kind"] not in covered:
            defaults.append(item["id"])
            covered.add(item["kind"])
    if selection is not None:
        chosen = list(dict.fromkeys([item for item in selection.source_ids if item in by_id] + defaults))[:6]
        topics = [TOPICS[key] for key in dict.fromkeys(selection.topics) if key in kinds]
    else:
        chosen = defaults[:6]
        topics = [TOPICS[key] for key in TOPICS if key in kinds][:4]
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(), "ai": selection is not None,
        "facts": [by_id[key] for key in chosen], "trends": snapshot["patterns"],
        "topics": topics, "missing": [TOPICS[key] for key in TOPICS if key in snapshot["scopes"] and key not in kinds],
    }


def briefing_context(entries):
    by_section = defaultdict(list)
    for row in entries:
        section = by_section[row["kind"]]
        if len(section) < 3:
            section.append({key: row[key] for key in ("id", "kind", "label", "observed_on", "created_at", "source", "details")})
    return {"records": [row for section in by_section.values() for row in section], "categories": sorted(by_section)}


def mount_clinical(app, settings, User):
    cache = OrderedDict()
    limiter = Limits()

    async def snapshot(repo, identity, days, preview=False, scopes=None):
        await repo.require_role("patient" if preview else "clinician")
        if days not in {7, 30, 90}:
            raise APIError(422, "clinical_window", "Choose a 7, 30 or 90 day window.")
        record = await rpc(repo, "read", p_id=str(identity), p_days=days, p_preview=preview, p_scopes=scopes)
        return clinical_snapshot(record)

    def cache_key(repo, identity, data):
        digest = sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
        return str(repo.actor), str(identity), digest

    @app.get("/api/v1/clinical/{audience}")
    async def index(audience: Literal["patient", "practice"], repo: User):
        await repo.require_role("patient" if audience == "patient" else "clinician")
        result = await rpc(repo, "index", p_patient=audience == "patient")
        if audience == "patient":
            return result

        # The demo roster is bounded; every row is reauthorized separately before it is enriched.
        active = [row for row in result["connections"] if row["state"] == "accepted" and row["scopes"]][:20]

        async def enrich(row):
            try:
                detail = await snapshot(repo, row["id"], 90)
            except APIError as exc:
                if exc.status == 404:
                    return None
                raise
            cutoff = (date.fromisoformat(detail["window_end"]) - timedelta(days=29)).isoformat()
            count = sum((item["observed_on"] or item["created_at"][:10]) >= cutoff for item in detail["entries"])
            return {**row, "last_checkin": detail["last_checkin"],
                    "observations": count,
                    "changes": [item["description"] for item in detail["patterns"][:2]],
                    "brief_available": "reports" in detail["scopes"] and bool(detail["entries"])}

        result["roster"] = [item for item in await asyncio.gather(*(enrich(row) for row in active)) if item]
        return result

    @app.post("/api/v1/clinical/practices")
    async def practice(body: Practice, repo: User):
        await repo.require_role("clinician")
        return await rpc(repo, "command", p_op="practice", p_data=body.model_dump())

    @app.post("/api/v1/clinical/invite")
    async def invite(body: Invite, repo: User):
        await repo.require_role("clinician")
        limiter.take(repo.actor, "clinical_invite", 6)
        return await rpc(repo, "command", p_op="invite", p_data=body.model_dump(mode="json"))

    @app.post("/api/v1/clinical/connections/{identity}/preview")
    async def preview(identity: UUID, body: Sharing, repo: User):
        return await snapshot(repo, identity, 30, True, body.scopes)

    @app.post("/api/v1/clinical/connections/{identity}/{action}")
    async def act(identity: UUID, action: Literal["accept", "decline", "revoke"], repo: User):
        await repo.require_role("patient")
        return await rpc(repo, "command", p_op=action, p_data={"id": str(identity)})

    @app.put("/api/v1/clinical/connections/{identity}/sharing")
    async def share(identity: UUID, body: Sharing, repo: User):
        await repo.require_role("patient")
        return await rpc(repo, "command", p_op="consent", p_data={"id": str(identity), **body.model_dump(mode="json")})

    @app.get("/api/v1/clinical/patients/{identity}")
    async def patient(identity: UUID, repo: User, days: int = Query(30)):
        data = await snapshot(repo, identity, days)
        if "reports" in data["scopes"]:
            data = {**data, "brief": cache.get(cache_key(repo, identity, data)) or make_brief(data)}
        return data

    @app.post("/api/v1/clinical/patients/{identity}/brief")
    async def brief(identity: UUID, request: Request, repo: User, days: int = Query(30)):
        data = await snapshot(repo, identity, days)
        if not {"reports", "brief_ai"} <= set(data["scopes"]):
            raise APIError(403, "clinical_scope_required", "The patient has not enabled AI briefing for this connection.")
        if not data["entries"]:
            raise APIError(422, "clinical_data_required", "There are no authorized observations in this window.")
        limiter.take(repo.actor, "clinical_brief", 4)
        bundle = request.app.state.prompts.current()
        key = settings.groq_api_key
        provider = GroqProvider(key.get_secret_value() if key else None, bundle.settings.conversation.provider_timeout_seconds)
        try:
            selection, _ = await completion(provider, settings.llm_model or bundle.settings.llm_model,
                system_prompt(bundle, ("base_system", "clinical_summary")),
                briefing_context(data["entries"]), BriefSelection, token_limit=750)
        finally:
            await provider.client.close()
        fresh = await snapshot(repo, identity, days)
        cache_id = cache_key(repo, identity, data)
        if cache_key(repo, identity, fresh) != cache_id:
            raise APIError(409, "clinical_data_changed", "Sharing or patient data changed while preparing this briefing.")
        result = make_brief(data, selection)
        cache[cache_id] = result
        cache.move_to_end(cache_id)
        if len(cache) > 64:
            cache.popitem(last=False)
        return result

    @app.get("/api/v1/clinical/patients/{identity}/report")
    async def report(identity: UUID, repo: User, days: int = Query(30)):
        data = await snapshot(repo, identity, days)
        if "reports" not in data["scopes"]:
            raise APIError(403, "clinical_scope_required", "The patient has not enabled reports for this connection.")
        key = cache_key(repo, identity, data)
        pdf = await asyncio.to_thread(render_pdf, data, cache.get(key) or make_brief(data))
        if cache_key(repo, identity, await snapshot(repo, identity, days)) != key:
            raise APIError(409, "clinical_data_changed", "Sharing or patient data changed while preparing the report.")
        return Response(pdf, media_type="application/pdf", headers={
            "Cache-Control": "no-store", "Content-Disposition": 'attachment; filename="hercircle-pre-visit.pdf"',
        })
