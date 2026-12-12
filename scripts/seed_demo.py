"""Provision only explicitly marked synthetic HerCircle users and demo rows."""
import argparse
import getpass
import json
import os
from urllib.parse import urlsplit
from uuid import UUID

import httpx

from preflight import ROOT, config

MANIFEST = ROOT / "supabase/seeds/demo_accounts.json"
MARKER = "hercircle_phase1_v1"
CLINIC = "c4bd9f4c-fdce-467e-be40-aab15f9d0401"
EMPLOYER = "c4bd9f4c-fdce-467e-be40-aab15f9d0402"
SYMPTOMS = ("c4bd9f4c-fdce-467e-be40-aab15f9d0403", "c4bd9f4c-fdce-467e-be40-aab15f9d0404")
RELATIONSHIPS = ("c4bd9f4c-fdce-467e-be40-aab15f9d0405", "c4bd9f4c-fdce-467e-be40-aab15f9d0406")


class SeedError(Exception):
    pass


def send(client, method, path, **options):
    response = client.request(method, path, **options)
    if not response.is_success:
        try:
            code = response.json().get("code") or response.json().get("error_code")
        except ValueError:
            code = None
        suffix = f" ({code})" if code and str(code).replace("_", "").isalnum() else ""
        raise SeedError(f"{method} {path} returned HTTP {response.status_code}{suffix}")
    return response


def accounts(client, manifest, password, marker=MARKER):
    existing = {}
    wanted = {record["email"] for record in manifest}
    for page in range(1, 1001):
        payload = send(client, "GET", "/auth/v1/admin/users", params={"page": page, "per_page": 100}).json()
        for user in payload["users"]:
            if user.get("email", "").lower() not in wanted:
                continue
            if (user.get("app_metadata", {}).get("hercircle_seed") != marker
                    or not user.get("email_confirmed_at")):
                raise SeedError("A reserved demo email is already in use by an account outside this seed.")
            existing[user["email"].lower()] = user
        if len(payload["users"]) < 100:
            break
    else:
        raise SeedError("Account inventory exceeded the seeder's safe limit.")

    ids = []
    for record in manifest:
        email = record["email"]
        if email not in existing:
            existing[email] = send(
                client, "POST", "/auth/v1/admin/users",
                json={"email": email, "password": password, "email_confirm": True,
                      "app_metadata": {"hercircle_seed": marker}},
            ).json()
        ids.append(str(UUID(existing[email]["id"])))
    return ids


def seed(client, password):
    manifest = json.loads(MANIFEST.read_text())
    # Check migration presence before creating any Auth users.
    send(client, "GET", "/rest/v1/hercircle_roles", params={"select": "role", "limit": 0})
    ids = accounts(client, manifest, password)
    patient, family, clinician, employer, second_patient = ids
    tables = {
        "roles": [{"user_id": actor, "role": row["role"]} for actor, row in zip(ids, manifest, strict=True)],
        "profiles": [{"id": actor, "preferred_name": row["name"]} for actor, row in zip(ids, manifest, strict=True)],
        "workspaces": [{"id": CLINIC, "name": "Lavender Demo Clinic", "kind": "clinic"},
                       {"id": EMPLOYER, "name": "Cream & Plum Demo Employer", "kind": "employer_demo"}],
        "workspace_memberships": [
            {"workspace_id": CLINIC, "workspace_kind": "clinic", "user_id": clinician, "role": "clinician"},
            {"workspace_id": EMPLOYER, "workspace_kind": "employer_demo", "user_id": employer, "role": "employer"},
        ],
        "processing_consents": [
            {"patient_id": owner, "purpose": purpose, "granted": False, "policy_version": "demo-v1"}
            for owner in (patient, second_patient)
            for purpose in ("voice_processing", "conversational_ai", "confirmed_history_context")
        ],
        "relationships": [
            {"id": RELATIONSHIPS[0], "patient_id": patient, "recipient_id": family,
             "recipient_role": "family", "workspace_id": None},
            {"id": RELATIONSHIPS[1], "patient_id": patient, "recipient_id": clinician,
             "recipient_role": "clinician", "workspace_id": CLINIC},
        ],
        "confirmed_symptoms": [
            {"id": SYMPTOMS[0], "patient_id": patient, "symptom_code": "hot_flashes",
             "occurred_on": "2026-12-01", "severity": 5},
            {"id": SYMPTOMS[1], "patient_id": second_patient, "symptom_code": "night_sweats",
             "occurred_on": "2026-12-02", "severity": None},
        ],
    }
    for name, rows in tables.items():
        send(client, "POST", f"/rest/v1/hercircle_{name}", json=rows,
             headers={"Prefer": "resolution=ignore-duplicates,return=minimal"})
    print("PASS: five confirmed synthetic accounts and their demo rows are provisioned.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", required=True)
    parser.parse_args()
    values = config()
    key = values["SUPABASE_SECRET_KEY"]
    url = values["SUPABASE_URL"]
    target = urlsplit(url)
    if not key or (target.scheme != "https" or not target.hostname or target.username
                   or target.password or target.path not in {"", "/"} or target.query or target.fragment):
        raise SystemExit("Expected SUPABASE_SECRET_KEY and an HTTPS SUPABASE_URL.")
    password = os.getenv("HERCIRCLE_DEMO_PASSWORD") or getpass.getpass("Synthetic accounts password: ")
    if not 12 <= len(password) <= 72:
        raise SystemExit("Use a demo-only password between 12 and 72 characters.")
    headers = {"apikey": key}
    if not key.startswith("sb_secret_"):
        headers["Authorization"] = f"Bearer {key}"
    try:
        with httpx.Client(base_url=url, headers=headers, timeout=15, trust_env=False) as client:
            seed(client, password)
    except SeedError as exc:
        raise SystemExit(f"FAIL: {exc}") from None
    except httpx.RequestError as exc:
        raise SystemExit(f"FAIL: Supabase request failed ({type(exc).__name__}).") from None


if __name__ == "__main__":
    main()
