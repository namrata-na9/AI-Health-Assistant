"""Supabase transport scoped to the authenticated user's access token."""
from uuid import UUID

import httpx
import jwt

from backend.schemas import Consent, Me, Profile, Symptom
from backend.settings import Settings


class APIError(Exception):
    def __init__(self, status: int, code: str, message: str):
        self.status, self.code, self.message = status, code, message


def invalid_session():
    return APIError(401, "invalid_session", "Sign in to continue.")


class Supabase:
    def __init__(self, client: httpx.AsyncClient, settings: Settings):
        self.client = client
        self.issuer = str(settings.supabase_url).rstrip("/") + "/auth/v1"
        self.key = settings.supabase_publishable_key.get_secret_value()

    async def request(self, method, path, token=None, **options):
        headers = {"apikey": self.key, **options.pop("headers", {})}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        try:
            return await self.client.request(method, path, headers=headers, **options)
        except httpx.RequestError:
            raise APIError(503, "supabase_unavailable", "The data service is temporarily unavailable.") from None

    async def verify(self, token: str):
        # Auth verifies the signature using the project's current signing mode.
        # Local claims are considered only after the trusted Auth response.
        response = await self.request("GET", "/auth/v1/user", token)
        if response.status_code in {400, 401, 403}:
            raise invalid_session()
        if response.status_code != 200:
            raise APIError(503, "auth_unavailable", "The sign-in service is temporarily unavailable.")
        try:
            claims = jwt.decode(
                token, options={"verify_signature": False, "verify_exp": True,
                                "verify_aud": True, "verify_iss": True,
                                "require": ["sub", "exp", "iss", "aud"]},
                issuer=self.issuer, audience="authenticated",
            )
            actor = UUID(claims["sub"])
            if actor != UUID(response.json()["id"]) or claims.get("role") != "authenticated":
                raise ValueError("Session identity mismatch")
            return actor
        except (jwt.PyJWTError, KeyError, TypeError, ValueError):
            raise invalid_session() from None

    async def ready(self):
        auth = await self.request("GET", "/auth/v1/settings")
        db = await self.request("GET", "/rest/v1/hercircle_roles", params={"select": "role", "limit": 1})
        if auth.status_code != 200 or db.status_code not in {401, 403} or db.json().get("code") != "42501":
            raise APIError(503, "not_ready", "The app database or authentication is not ready.")


class UserRepository:
    def __init__(self, supabase: Supabase, token: str, actor: UUID):
        self.supabase, self.token, self.actor = supabase, token, actor

    async def rows(self, table, *, method="GET", params=None, **options):
        response = await self.supabase.request(method, "/rest/v1/" + table, self.token, params=params, **options)
        if response.status_code == 401:
            raise invalid_session()
        if response.status_code == 403:
            raise APIError(403, "forbidden", "This account cannot access that resource.")
        if response.status_code in {404, 409, 410, 422}:
            code = response.json().get("code")
            if code in {"PT404", "PT409", "PT410", "PT422"}:
                raise APIError(response.status_code, "checkin_conflict",
                               "This check-in changed, expired, or could not be saved.")
        if not response.is_success:
            raise APIError(503, "database_unavailable", "The app database is temporarily unavailable.")
        return response.json() if response.content else None

    async def roles(self):
        rows = await self.rows("hercircle_roles", params={"select": "role", "user_id": f"eq.{self.actor}", "order": "role"})
        return [row["role"] for row in rows]

    async def require_role(self, role):
        if role not in await self.roles():
            raise APIError(403, "forbidden", "This account cannot open that portal.")

    async def profile(self):
        profiles = await self.rows("hercircle_profiles", params={"id": f"eq.{self.actor}"})
        return Profile.model_validate(profiles[0]) if profiles else None

    async def me(self):
        profile = await self.profile()
        workspaces = await self.rows("hercircle_workspace_memberships",
                                     params={"select": "workspace_id,workspace_kind,role", "active": "eq.true"})
        return Me(profile=profile, roles=await self.roles(),
                  workspaces=workspaces, consents=await self.consents())

    async def update_profile(self, payload):
        rows = await self.rows("hercircle_profiles", method="PATCH", params={"id": f"eq.{self.actor}"},
                               json=payload.model_dump(), headers={"Prefer": "return=representation"})
        if not rows:
            raise APIError(404, "profile_missing", "No patient profile was provisioned for this account.")
        return Profile.model_validate(rows[0])

    async def consents(self):
        rows = await self.rows("hercircle_processing_consents", params={"select": "purpose,granted,policy_version,changed_at",
                                                                       "patient_id": f"eq.{self.actor}"})
        return [Consent.model_validate(row) for row in rows]

    async def update_consent(self, purpose, payload):
        # The conflict target is the caller's own patient ID and consent purpose.
        params = {"patient_id": f"eq.{self.actor}", "purpose": f"eq.{purpose}",
                  "select": "purpose,granted,policy_version,changed_at"}
        values = payload.model_dump()
        rows = await self.rows("hercircle_processing_consents", method="PATCH", params=params, json=values,
                               headers={"Prefer": "return=representation"})
        if not rows:
            await self.rows("hercircle_processing_consents", method="POST",
                            json={**values, "patient_id": str(self.actor), "purpose": purpose},
                            headers={"Prefer": "resolution=ignore-duplicates,return=representation"})
            rows = await self.rows("hercircle_processing_consents", method="PATCH", params=params, json=values,
                                   headers={"Prefer": "return=representation"})
        return Consent.model_validate(rows[0])

    async def symptoms(self):
        rows = await self.rows("hercircle_confirmed_symptoms",
                               params={"patient_id": f"eq.{self.actor}", "order": "occurred_on.desc.nullslast,id",
                                       "limit": 25})
        return [Symptom.model_validate(row) for row in rows]

    async def confirmed_context(self, limit):
        if not limit:
            return []
        rows = await self.rows("hercircle_confirmed_checkins", params={
            "select": "observations,confirmed_at", "patient_id": f"eq.{self.actor}",
            "order": "confirmed_at.desc,id", "limit": limit,
        })
        fields = {"category", "label", "presence", "timing"}
        return [{"confirmed_at": row["confirmed_at"], "observations": [
            {key: value for key, value in observation.items() if key in fields}
            for observation in row["observations"][:8] if isinstance(observation, dict)
        ]} for row in rows]
