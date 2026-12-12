"""Add two fictional patients to the existing Dr. Rivera practice."""
import argparse
import csv
from datetime import date, timedelta
import io
import json
import os

import httpx

from preflight import config
from seed_clinical import SCOPES
from seed_demo import SeedError, accounts, send

MARKER = "hercircle_clinical_roster_v1"
PATIENTS = (
    {"email": "hercircle-demo-priya@example.com", "name": "Priya Shah", "stage": "perimenopause"},
    {"email": "hercircle-demo-evelyn@example.com", "name": "Evelyn Brooks", "stage": "postmenopause"},
)


def history(patient, as_of):
    output = io.StringIO()
    writer = csv.DictWriter(output, fieldnames=("kind", "observed_on", "label", "details", "source_ref"))
    writer.writeheader()

    def day(ago):
        return (as_of - timedelta(days=ago)).isoformat()

    def add(kind, ago, label, **details):
        writer.writerow({"kind": kind, "observed_on": day(ago), "label": label, "details": json.dumps(details),
                         "source_ref": f"{MARKER}-{kind}-{ago}"})

    priya = patient["stage"] == "perimenopause"
    for ago in range(24, -1, -2):
        swing = ago // 2 % 3
        recent = ago < 10
        hours = (6.0 if recent else 7.0) + swing * 0.3 if priya else (7.5 if recent else 6.6) + swing * 0.2
        add("sleep", ago, "Sleep diary", hours=round(hours, 1), interruptions=1 + swing, night_sweats=priya and swing == 2)
        add("mood", ago, "Mood and focus", mood=(5 if recent and priya else 7) + swing, stress=4 + swing)
        add("symptom", ago, "Hot flashes" if priya else "Morning joint stiffness",
            severity=(5 if recent else 3) + swing if priya else (3 if recent else 5) + swing)

    if priya:
        for ago, flow in [(73, "moderate"), (38, "heavy"), (9, "moderate")]:
            add("period", ago, "Period", start_on=day(ago), end_on=day(ago - 4), flow=flow)
        add("lab", 15, "TSH", category="thyroid", value=2.4, unit="mIU/L")
        add("quality_of_life", 6, "Sleep and work", work="Wanted to discuss concentration after interrupted sleep.")
    else:
        add("treatment", 17, "Recorded HRT patch", start_on=day(17), route="Transdermal",
            experience="Brought a symptom diary to discuss alongside the recorded treatment dates.")
        add("lab", 12, "Vitamin D", category="nutritional", value=31, unit="ng/mL")
        add("quality_of_life", 5, "Walking routine", daily_activities="Took shorter walks on days with more stiffness.")
    return output.getvalue()


def seed(values, password, as_of):
    base = os.getenv("HERCIRCLE_API_URL", "http://127.0.0.1:8000")
    public_key, secret_key = values["SUPABASE_PUBLISHABLE_KEY"], values["SUPABASE_SECRET_KEY"]
    if not (public_key and secret_key and values["SUPABASE_URL"].startswith("https://")):
        raise SeedError("Expected an HTTPS Supabase URL and existing publishable and server keys.")
    admin_headers = {"apikey": secret_key}
    if not secret_key.startswith("sb_secret_"):
        admin_headers["Authorization"] = f"Bearer {secret_key}"

    with httpx.Client(base_url=base, timeout=30, trust_env=False) as api:
        def login(email):
            auth = send(api, "POST", values["SUPABASE_URL"] + "/auth/v1/token?grant_type=password",
                headers={"apikey": public_key}, json={"email": email, "password": password}).json()
            return {"Authorization": "Bearer " + auth["access_token"]}

        clinician = login("hercircle-demo-clinician@example.com")
        clinical = "/api/v1/clinical/"
        practice = send(api, "GET", clinical + "practice", headers=clinician).json()["practices"]
        if len(practice) != 1:
            raise SeedError("Expected one existing Dr. Rivera practice before adding seeded patients.")
        workspace = practice[0]["id"]

        with httpx.Client(base_url=values["SUPABASE_URL"], headers=admin_headers, timeout=20, trust_env=False) as admin:
            ids = accounts(admin, PATIENTS, password, MARKER)
            tables = {
                "roles": [{"user_id": identity, "role": "patient"} for identity in ids],
                "profiles": [{"id": identity, "preferred_name": patient["name"], "life_stage": patient["stage"], "timezone": "America/Chicago"}
                             for identity, patient in zip(ids, PATIENTS, strict=True)],
            }
            for table, rows in tables.items():
                send(admin, "POST", f"/rest/v1/hercircle_{table}", json=rows,
                     headers={"Prefer": "resolution=ignore-duplicates,return=minimal"})

        for patient, days_until_visit in zip(PATIENTS, (4, 9), strict=True):
            headers = login(patient["email"])
            entries = send(api, "POST", "/api/v1/dashboard/import", headers=headers,
                           json={"format": "csv", "content": history(patient, as_of)}).json()
            index = send(api, "GET", clinical + "patient", headers=headers).json()
            existing = [row for row in index["connections"] if row["workspace_id"] == workspace
                        and (row["clinician"] or "").startswith("Dr. Rivera")]
            pending = next((row for row in existing if row["state"] == "pending"), None)
            if not pending and existing:
                print(f'{patient["name"]}: existing connection and consent preserved.')
                continue
            invitation = pending or send(api, "POST", clinical + "invite", headers=clinician,
                                         json={"workspace_id": workspace, "email": patient["email"]}).json()
            connection = clinical + f'connections/{invitation["id"]}/'
            send(api, "POST", connection + "accept", headers=headers)
            send(api, "PUT", connection + "sharing", headers=headers,
                 json={"scopes": SCOPES, "appointment_on": (as_of + timedelta(days=days_until_visit)).isoformat()})
            print(f'{patient["name"]}: {entries["inserted"]} fictional observations imported and Clinical sharing enabled.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--as-of", type=date.fromisoformat, required=True, help="Anchor the fictional history to YYYY-MM-DD.")
    args = parser.parse_args()
    password = os.getenv("HERCIRCLE_DEMO_PASSWORD")
    if not password:
        raise SystemExit("Load the private synthetic demo credentials before seeding.")
    try:
        seed(config(), password, args.as_of)
    except SeedError as exc:
        raise SystemExit(f"FAIL: {exc}") from None
    except httpx.RequestError as exc:
        raise SystemExit(f"FAIL: request failed ({type(exc).__name__}).") from None


if __name__ == "__main__":
    main()
