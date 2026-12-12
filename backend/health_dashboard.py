"""Owner-only tracking, imports, dashboard summaries and optional insight wording."""
from datetime import date, datetime, time, timedelta, timezone
import re
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from fastapi import Query, Request, Response
from pydantic import Field, ValidationError

from backend.audio import GroqProvider, Limits
from backend.health_import import parse_import
from backend.health_models import EntryInput, EntryUpdate, ExplainInput, ImportInput, MODULE_KINDS, Module
from backend.health_patterns import build_patterns, cycle_summary, daily_snapshot, in_module, voice_entries, verified_wording, SENSITIVE
from backend.repository import APIError
from backend.voice import require_consent
from backend.voice_ai import completion, system_prompt
from backend.voice_schemas import Strict

TABLE = "hercircle_health_entries"
ENTRY_FIELDS = "id,kind,observed_on,label,details,private,source,source_ref,created_at,updated_at,version"
MAX_ROWS = 500


class InsightWording(Strict):
    text: str = Field(min_length=1, max_length=300)


def normalize(entry):
    result = entry.model_dump(mode="json", exclude={"id"})
    if (result["kind"] == "symptom" and not result["details"].get("eligible_sexual_summary")
            and any(word in result["label"].casefold() for word in SENSITIVE)):
        result["private"] = True
    return result


class HealthRepository:
    def __init__(self, repo):
        self.repo = repo
        self.owner = {"patient_id": f"eq.{repo.actor}"}

    async def manual_rows(self, start, end):
        raw = await self.repo.rows(TABLE, params={
            **self.owner, "select": ENTRY_FIELDS, "and": f"(observed_on.gte.{start},observed_on.lte.{end})",
            "order": "observed_on.desc,id", "limit": MAX_ROWS + 1,
        })
        rows = []
        for row in raw[:MAX_ROWS]:
            try:
                parsed = EntryInput.model_validate({key: row[key] for key in
                    ("id", "kind", "observed_on", "label", "details", "private")})
            except (KeyError, ValidationError):
                # Owner-side direct writes still go through input validation before use in analytics.
                continue
            rows.append({**row, **normalize(parsed)})
        return rows, len(raw) > MAX_ROWS

    async def overview(self, start, end, zone=timezone.utc):
        entries, capped = await self.manual_rows(start, end)
        start_at = datetime.combine(start, time.min, zone).astimezone(timezone.utc).isoformat()
        end_at = datetime.combine(end + timedelta(days=1), time.min, zone).astimezone(timezone.utc).isoformat()
        voice = await self.repo.rows("hercircle_confirmed_checkins", params={
            **self.owner, "select": "id,confirmed_at,observations",
            "and": f"(confirmed_at.gte.{start_at},confirmed_at.lt.{end_at})",
            "order": "confirmed_at.desc,id", "limit": MAX_ROWS + 1,
        })
        projected = list(voice_entries(voice[:MAX_ROWS]))
        rows = [*entries, *(row for row in projected if not row["observed_on"]
                            or start.isoformat() <= row["observed_on"] <= end.isoformat())]
        rows.sort(key=lambda row: (row["observed_on"] or row["created_at"][:10], row["id"]), reverse=True)
        return rows, capped or len(voice) > MAX_ROWS, recent_checkins(projected)

    async def create(self, body):
        values = normalize(body)
        identity = str(body.id or uuid4())
        headers = {"Prefer": "resolution=ignore-duplicates,return=representation"}
        rows = await self.repo.rows(TABLE, method="POST", params={"on_conflict": "id", "select": ENTRY_FIELDS},
                                    json={"id": identity, **values}, headers=headers)
        if rows:
            return rows[0]
        existing = await self.one(identity)
        if existing["source"] != "manual" or any(existing[key] != value for key, value in values.items()):
            raise APIError(409, "entry_conflict", "This entry ID already belongs to different data.")
        return existing

    async def one(self, identity):
        rows = await self.repo.rows(TABLE, params={**self.owner, "id": f"eq.{identity}", "select": ENTRY_FIELDS})
        if not rows:
            raise APIError(404, "entry_not_found", "No tracking entry was found.")
        return rows[0]

    async def update(self, identity, body):
        current = await self.one(identity)
        try:
            entry = EntryInput.model_validate({**body.model_dump(exclude={"version"}), "kind": current["kind"]})
        except ValidationError:
            raise APIError(422, "invalid_tracking_details", "Check the tracking fields, dates and units.") from None
        values = normalize(entry)
        del values["kind"]
        rows = await self.repo.rows(TABLE, method="PATCH",
                                    params={**self.owner, "id": f"eq.{identity}", "version": f"eq.{body.version}",
                                            "select": ENTRY_FIELDS}, json=values, headers={"Prefer": "return=representation"})
        if not rows:
            raise APIError(409, "entry_changed", "This entry changed. Refresh and try again.")
        return rows[0]

    async def delete(self, identity, version):
        await self.one(identity)
        rows = await self.repo.rows(TABLE, method="DELETE",
                                    params={**self.owner, "id": f"eq.{identity}", "version": f"eq.{version}"},
                                    headers={"Prefer": "return=representation"})
        if not rows:
            raise APIError(409, "entry_changed", "This entry changed. Refresh and try again.")

    async def import_rows(self, file_format, content):
        entries, total = parse_import(file_format, content)
        # Compare known identities before a write so changed source records are surfaced instead of silently overwritten.
        keys = ",".join(row["source_key"] for row in entries)
        existing = await self.repo.rows(TABLE, params={
            **self.owner, "source_key": f"in.({keys})", "select": "source_key,kind,observed_on,label,details,private",
        })
        matches = {row["source_key"]: row for row in existing}
        pending = []
        conflicts = 0
        for row in entries:
            if row["kind"] == "symptom" and any(word in row["label"].casefold() for word in SENSITIVE):
                row["private"] = True
            previous = matches.get(row["source_key"])
            if not previous:
                pending.append(row)
            elif any(previous[key] != row[key] for key in ("kind", "observed_on", "label", "details", "private")):
                conflicts += 1
        written = []
        if pending:
            written = await self.repo.rows(TABLE, method="POST", params={"on_conflict": "patient_id,source_key"},
                json=pending, headers={"Prefer": "resolution=ignore-duplicates,return=representation"})
        return {"inserted": len(written), "duplicates": total - len(written) - conflicts, "conflicts": conflicts}


async def dashboard_window(repo, days=90):
    profile = await repo.profile()
    zone = ZoneInfo(profile.timezone) if profile else timezone.utc
    today = datetime.now(zone).date()
    return today - timedelta(days=days - 1), today, zone


def module_payload(entries, module, capped):
    rows = [row for row in entries if in_module(row, module)]
    intervals = cycle_summary(rows) if module == "cycle-hormones" else []
    overlay = []
    if module == "treatments-labs":
        overlay = [row for row in entries if row["kind"] == "symptom" and not row["private"]
                   and not row["details"].get("eligible_sexual_summary")
                   and row.get("observed_on") and isinstance(row["details"].get("severity"), int)]
    return {"entries": rows, "cycle_intervals": intervals, "symptom_overlay": overlay, "truncated": capped}


def recent_checkins(entries):
    """Summarize saved voice observations using confirmation time, not symptom onset."""
    grouped = {}
    voice = sorted((row for row in entries if row["source"] == "voice"),
                   key=lambda row: row["created_at"], reverse=True)
    for row in voice:
        identity = row["id"].rsplit(":", 1)[0]
        if identity not in grouped and len(grouped) >= 3:
            continue
        receipt = grouped.setdefault(identity, {"id": identity, "confirmed_at": row["created_at"],
                                                "observations": [], "private_count": 0})
        if row["private"]:
            receipt["private_count"] += 1
        else:
            receipt["observations"].append({
                "label": row["label"], "kind": row["kind"], "severity": row["details"].get("severity"),
                "presence": row["details"].get("presence"),
            })
    return list(grouped.values())


def mount_dashboard(app, settings, user):
    limiter = Limits()

    async def service(repo):
        await repo.require_role("patient")
        return HealthRepository(repo)

    @app.get("/api/v1/dashboard")
    async def dashboard(repo: user):
        health = await service(repo)
        start, end, zone = await dashboard_window(repo)
        entries, capped, receipts = await health.overview(start, end, zone)
        ordinary = [row for row in entries if not row["details"].get("eligible_sexual_summary")]
        index = {row["id"]: row for row in ordinary if not row["private"]}
        patterns = build_patterns(ordinary, end)
        for pattern in patterns:
            pattern["sources"] = [
                {"id": key, "label": index[key]["label"], "observed_on": index[key]["observed_on"],
                 "source": index[key]["source"], "kind": index[key]["kind"]}
                for key in pattern["source_ids"] if key in index
            ]
        return {
            "counts": {module: sum(in_module(row, module) for row in entries) for module in MODULE_KINDS},
            "patterns": patterns, "window_start": start, "window_end": end, "truncated": capped,
            "snapshot": daily_snapshot(ordinary, end),
            "recent_checkins": receipts,
            "cycle_intervals": cycle_summary([row for row in entries if not row["private"]]),
            "visit_entries": [row for row in ordinary if not row["private"]][:12],
        }

    @app.get("/api/v1/dashboard/modules/{module}")
    async def module_detail(module: Module, repo: user, days: int = Query(365, ge=7, le=730)):
        health = await service(repo)
        entries, capped, _ = await health.overview(*(await dashboard_window(repo, days)))
        return module_payload(entries, module, capped)

    @app.post("/api/v1/dashboard/entries", status_code=201)
    async def create(body: EntryInput, repo: user):
        return await (await service(repo)).create(body)

    @app.put("/api/v1/dashboard/entries/{identity}")
    async def update(identity: UUID, body: EntryUpdate, repo: user):
        return await (await service(repo)).update(identity, body)

    @app.delete("/api/v1/dashboard/entries/{identity}", status_code=204)
    async def delete(identity: UUID, repo: user, version: int = Query(ge=1)):
        await (await service(repo)).delete(identity, version)
        return Response(status_code=204)

    @app.post("/api/v1/dashboard/import")
    async def import_file(body: ImportInput, repo: user):
        return await (await service(repo)).import_rows(body.format, body.content)

    @app.post("/api/v1/dashboard/explain")
    async def explain(body: ExplainInput, request: Request, repo: user):
        health = await service(repo)
        await require_consent(repo, "conversational_ai")
        start, end, zone = await dashboard_window(repo)
        entries, _, _ = await health.overview(start, end, zone)
        pattern = next((item for item in build_patterns([row for row in entries if not row["details"].get("eligible_sexual_summary")], end) if item["id"] == body.pattern_id), None)
        if pattern is None:
            raise APIError(404, "pattern_not_found", "There is not enough current evidence for this pattern.")
        direction, fact = verified_wording(pattern)
        limiter.take(repo.actor, "insight", 4)
        bundle = request.app.state.prompts.current()
        key = settings.groq_api_key
        ai = GroqProvider(key.get_secret_value() if key else None, bundle.settings.conversation.provider_timeout_seconds)
        try:
            reply, _ = await completion(ai, settings.llm_model or bundle.settings.llm_model,
                                        system_prompt(bundle, ("health_insights",)),
                                        {"verified_fact": fact, "kind": pattern["kind"]}, InsightWording)
        finally:
            await ai.client.close()
        await require_consent(repo, "conversational_ai")
        banned = r"\d|\b(?:caus\w*|diagnos\w*|prescrib\w*|dose|increase your|decrease your)\b"
        directional = {"higher": r"\b(?:higher|more|longer|greater)\b",
                       "lower": r"\b(?:lower|less|shorter|fewer)\b", "equal": r"\b(?:same|equal|unchanged)\b"}
        if re.search(banned, reply.text, re.I) or not re.search(directional[direction], reply.text, re.I):
            return {"text": fact, "source": "verified"}
        return {"text": reply.text, "source": "groq"}
