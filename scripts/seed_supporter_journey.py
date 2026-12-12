"""Authorize a small synthetic Maya summary from existing seeded health observations."""
import os
from datetime import date, timedelta

import httpx

from preflight import config


def main():
    env = config()
    password = os.getenv("HERCIRCLE_DEMO_PASSWORD")
    if not password:
        raise SystemExit("Load the private demo environment first.")
    base = os.getenv("HERCIRCLE_API_URL", "http://127.0.0.1:8000") + "/api/v1/"
    api_key = env["SUPABASE_PUBLISHABLE_KEY"]

    with httpx.Client(timeout=30, trust_env=False) as client:
        def sign_in(role):
            result = client.post(env["SUPABASE_URL"] + "/auth/v1/token?grant_type=password",
                headers={"apikey": api_key},
                json={"email": f"hercircle-demo-{role}@example.com", "password": password})
            result.raise_for_status()
            data = result.json()
            return data["user"]["id"], {"Authorization": f"Bearer {data['access_token']}"}

        def call(path, headers, method="GET", payload=None):
            response = client.request(method, base + path, headers=headers, json=payload)
            response.raise_for_status()
            return response.json()

        try:
            _, patient = sign_in("patient")
            family_id, family = sign_in("family")
            def invitations():
                return [item for item in call("journey", patient)["connections"] if item["recipient_id"] == family_id]

            rows = invitations()
            accepted = next((item for item in rows if item["state"] == "accepted"), None)
            if not accepted:
                pending = next((item for item in rows if item["state"] == "pending"), None)
                if not pending and rows:
                    raise SystemExit("Existing declined or revoked invitation was preserved.")
                if not pending:
                    pending = call("support/invite", patient, "POST",
                                   {"email": "hercircle-demo-family@example.com", "relationship_type": "partner"})
                call(f"support/invitations/{pending['id']}/accept_invite", family, "POST")
                accepted = next(item for item in invitations() if item["state"] == "accepted")

            path = "journey/" + accepted["relationship_id"]
            preview = call(path + "/preview", patient)
            if preview["summary"]["updated_at"]:
                print("Existing consent was preserved.")
                return
            # Match only synthetic source references created by the Maya seed.
            refs = client.get(env["SUPABASE_URL"] + "/rest/v1/hercircle_health_entries",
                headers={**patient, "apikey": api_key},
                params={"select": "id,version,source_ref", "source_ref": "like.maya-fictional-v1-*", "limit": 200})
            refs.raise_for_status()
            fixture_refs = {f"manual:{row['id']}:{row['version']}" for row in refs.json()}
            categories = ["wellbeing", "sleep", "physical"]
            cutoff = (date.today() - timedelta(days=13)).isoformat()
            chosen = [row["ref"] for row in preview["candidates"] if row["ref"] in fixture_refs
                      and row["category"] in categories and (row["day"] or "") >= cutoff]
            if not chosen:
                raise SystemExit("No recent Maya fixtures found. Seed Maya's fictional health history first.")
            call(path + "/consent", patient, "PUT", {"categories": categories, "observations": chosen})
            result = call(path + "/summary", family)
            assert result["themes"] and len(result["suggestions"]) == 3
            print("PASS Maya shared demo summary and three support suggestions")
        except httpx.HTTPStatusError as exc:
            raise SystemExit(f"FAIL support demo setup: HTTP {exc.response.status_code}") from None


if __name__ == "__main__":
    main()
