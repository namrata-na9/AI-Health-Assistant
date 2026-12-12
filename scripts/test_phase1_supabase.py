"""Live Phase 1 acceptance checks using real email/password JWTs, without a server key."""
import getpass
import json
import os
from uuid import UUID

import httpx

from preflight import ROOT, CheckError, Report, config, require
from seed_demo import CLINIC, EMPLOYER, SYMPTOMS


def check(response, code=200):
    require(response.status_code == code, f"expected HTTP {code}, got {response.status_code}")
    return response.json()


def run(report, values, password):
    manifest = json.loads((ROOT / "supabase/seeds/demo_accounts.json").read_text())
    key = values["SUPABASE_PUBLISHABLE_KEY"]
    api_url = os.getenv("HERCIRCLE_API_URL", "http://127.0.0.1:8000")
    with (httpx.Client(base_url=values["SUPABASE_URL"], headers={"apikey": key}, timeout=15) as supa,
          httpx.Client(base_url=api_url, timeout=15) as api):
        tokens = {}
        ids = {}

        def sign_in(row):
            return check(supa.post("/auth/v1/token", params={"grant_type": "password"},
                                   json={"email": row["email"], "password": password}))

        def data_for(token, path, **params):
            return check(supa.get(f"/rest/v1/hercircle_{path}", params=params,
                                  headers={"Authorization": f"Bearer {token}"}))

        for row in manifest:
            email = row["email"]
            ok, session = report.check(f"Live Auth login: {email}", lambda: sign_in(row))
            if ok:
                tokens[email] = session["access_token"]
                ids[email] = str(UUID(session["user"]["id"]))
        ready, _ = report.check("Phase 1 hosted database readiness via FastAPI",
                                lambda: check(api.get("/api/v1/ready")))
        if len(tokens) != len(manifest):
            report.show("Live role and RLS tests", "SKIPPED", "all seeded test accounts are required")
            return
        for index, row in enumerate(manifest):
            email, role = row["email"], row["role"]
            token = tokens[email]
            headers = {"Authorization": f"Bearer {token}"}

            def own_rows():
                actual_roles = data_for(token, "roles", select="role")
                require(actual_roles == [{"role": role}], "unexpected database roles")
                profiles = data_for(token, "profiles", select="id")
                require(profiles == [{"id": ids[email]}], "profile RLS did not isolate the actor")
                symptoms = data_for(token, "confirmed_symptoms", select="id")
                expected = [{"id": SYMPTOMS[0]}] if index == 0 else [{"id": SYMPTOMS[1]}] if index == 4 else []
                require(symptoms == expected, "confirmed symptom RLS did not isolate the actor")
                workspace = CLINIC if role == "clinician" else EMPLOYER if role == "employer" else None
                require(data_for(token, "workspaces", select="id") == ([{"id": workspace}] if workspace else []),
                        "workspace RLS did not isolate the actor")

            report.check(f"Live authenticated RLS: {email}", own_rows)
            if ready:
                report.check(f"FastAPI allows {role} portal: {email}",
                             lambda: check(api.get(f"/api/v1/portals/{role}", headers=headers)))
                denied = "employer" if role != "employer" else "patient"
                report.check(f"FastAPI rejects unrelated portal: {email}",
                             lambda: check(api.get(f"/api/v1/portals/{denied}", headers=headers), 403))
        report.check("Anonymous app access denied", lambda: require(
            supa.get("/rest/v1/hercircle_profiles", params={"select": "id"}).status_code in (401, 403),
            "anonymous access was not denied"))
        report.check("Forged API token rejected", lambda: check(
            api.get("/api/v1/me", headers={"Authorization": "Bearer invalid.token"}), 401))


if __name__ == "__main__":
    report = Report()
    try:
        run(report, config(), os.getenv("HERCIRCLE_DEMO_PASSWORD") or getpass.getpass("Synthetic accounts password: "))
    except (CheckError, httpx.RequestError) as exc:
        report.show("Live Phase 1 integration", "FAIL", type(exc).__name__)
    raise SystemExit(report.exit_code())
