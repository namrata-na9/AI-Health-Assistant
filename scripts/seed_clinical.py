"""Connect the existing fictional Maya and Dr. Rivera accounts through Clinical consent."""
import os

import httpx

from preflight import config

SCOPES = ["profile", "mood", "period", "sleep", "symptom", "treatment", "lab", "quality_of_life", "reports", "brief_ai"]


def main():
    cfg = config()
    password = os.getenv("HERCIRCLE_DEMO_PASSWORD")
    if not password:
        raise SystemExit("Load the private synthetic demo credentials first.")
    base = os.getenv("HERCIRCLE_API_URL", "http://127.0.0.1:8000") + "/api/v1/clinical/"
    patient_email = "hercircle-demo-patient@example.com"

    with httpx.Client(timeout=30, trust_env=False) as client:
        def login(email):
            response = client.post(cfg["SUPABASE_URL"] + "/auth/v1/token?grant_type=password",
                headers={"apikey": cfg["SUPABASE_PUBLISHABLE_KEY"]}, json={"email": email, "password": password})
            response.raise_for_status()
            return {"Authorization": "Bearer " + response.json()["access_token"]}

        def call(path, headers, method="GET", payload=None):
            response = client.request(method, base + path, headers=headers, json=payload)
            response.raise_for_status()
            return response.json()

        try:
            clinician = login("hercircle-demo-clinician@example.com")
            patient = login(patient_email)
            practices = call("practice", clinician)["practices"]
            workspace = practices[0]["id"] if practices else call(
                "practices", clinician, "POST", {"name": "Rivera Menopause Care"})["id"]
            existing = [row for row in call("patient", patient)["connections"]
                        if row["workspace_id"] == workspace and row["clinician"].startswith("Dr. Rivera")]
            accepted = next((row for row in existing if row["state"] == "accepted"), None)
            if accepted:
                print("Existing clinical sharing choices were preserved.")
                return
            pending = next((row for row in existing if row["state"] == "pending"), None)
            if not pending and existing:
                raise SystemExit("Existing declined or revoked invitation was preserved.")
            invitation = pending or call("invite", clinician, "POST", {"workspace_id": workspace, "email": patient_email})
            identity = invitation["id"]
            call(f"connections/{identity}/accept", patient, "POST")
            call(f"connections/{identity}/sharing", patient, "PUT", {"scopes": SCOPES})
            detail = call(f"patients/{identity}?days=90", clinician)
            print("PASS Maya connected to Dr. Rivera. Authorized entries:", len(detail["entries"]))
        except httpx.HTTPStatusError as exc:
            raise SystemExit(f"FAIL clinical seed: HTTP {exc.response.status_code}") from None


if __name__ == "__main__":
    main()
