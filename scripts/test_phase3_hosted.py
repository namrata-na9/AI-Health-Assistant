"""Verify the Phase 3 API and hosted RLS using seeded synthetic accounts."""
from datetime import datetime, timedelta, timezone
import os
from uuid import uuid4

import httpx

from preflight import config


def checked(response, expected=(200,)):
    if response.status_code not in expected:
        try:
            code = response.json().get("error", {}).get("code") or response.json().get("code")
        except (AttributeError, ValueError):
            code = None
        raise AssertionError(f"{response.request.method} {response.request.url.path}: HTTP {response.status_code} ({code})")
    return response.json() if response.content else None


def main():
    values = config()
    password = os.environ.get("HERCIRCLE_DEMO_PASSWORD")
    if not password:
        raise SystemExit("Load the private synthetic demo credentials first.")
    key = values["SUPABASE_PUBLISHABLE_KEY"]
    api_addr = os.getenv("HERCIRCLE_API_URL", "http://127.0.0.1:8000")
    nonce = "phase3-test-" + uuid4().hex
    today = datetime.now(timezone.utc).date()
    cleanup = {}
    limits = httpx.Limits(max_keepalive_connections=0)
    with (httpx.Client(base_url=values["SUPABASE_URL"], headers={"apikey": key}, timeout=20,
                       limits=limits, trust_env=False) as db,
          httpx.Client(base_url=api_addr, timeout=45, limits=limits, trust_env=False) as api):
        def headers(role):
            session = checked(db.post("/auth/v1/token", params={"grant_type": "password"}, json={
                "email": f"hercircle-demo-{role}@example.com", "password": password,
            }))
            return {"Authorization": f"Bearer {session['access_token']}"}

        owner = headers("patient")
        other = headers("patient-b")
        family = headers("family")

        def create(kind, label, data, days_ago=0):
            identity = str(uuid4())
            cleanup[identity] = 1
            response = checked(api.post("/api/v1/dashboard/entries", headers=owner, json={
                "id": identity, "kind": kind, "observed_on": (today - timedelta(days=days_ago)).isoformat(),
                "label": label, "details": data,
            }), (201,))
            return response

        try:
            initial = checked(api.get("/api/v1/dashboard/modules/sleep-energy", headers=owner))
            raw_voice = checked(db.get("/rest/v1/hercircle_confirmed_checkins",
                params={"select": "id,observations", "limit": 20}, headers=owner))
            # Use the records created by the previous Phase 2 synthetic acceptance run.
            confirmed = {item["id"] for item in raw_voice}
            result = checked(api.get("/api/v1/dashboard/modules/physical-health", headers=owner))
            if confirmed:
                assert any(item["source"] == "voice" and item["id"].split(":")[0] in confirmed
                           for item in initial["entries"] + result["entries"])
                print("PASS hosted confirmed voice observations synchronize with the dashboard")
            else:
                print("SKIPPED hosted voice projection: no previously confirmed synthetic check-in")
            entry = create("symptom", "Fictional urinary urgency", {"domain": "urinary", "severity": 3})
            assert entry["private"] is True
            updated = checked(api.put(f"/api/v1/dashboard/entries/{entry['id']}", headers=owner, json={
                "label": "Fictional private correction", "observed_on": today.isoformat(),
                "details": {"domain": "urinary", "severity": 2}, "version": 1,
            }))
            cleanup[entry["id"]] = updated["version"]
            assert updated["version"] == 2 and updated["private"] is True
            for observer in (other, family):
                assert checked(db.get("/rest/v1/hercircle_health_entries",
                    params={"select": "id", "id": f"eq.{entry['id']}"}, headers=observer)) == []
            assert api.get("/api/v1/dashboard", headers=family).status_code == 403
            assert api.get("/api/v1/dashboard").status_code == 401
            print("PASS hosted create, edit, private flag, cross-patient and family denial")
            content = (f"kind,observed_on,label,details,source_ref\n"
                       f'lab,{today},Fictional lab,"{{""value"":4,""unit"":""mIU/L"",""reference_high"":5}}",{nonce}\n')
            request = {"format": "csv", "content": content}
            first = checked(api.post("/api/v1/dashboard/import", headers=owner, json=request))
            second = checked(api.post("/api/v1/dashboard/import", headers=owner, json=request))
            assert first["inserted"] == 1 and second["duplicates"] == 1
            imported = checked(db.get("/rest/v1/hercircle_health_entries",
                params={"select": "id,version,details,source", "source_ref": f"eq.{nonce}"}, headers=owner))
            assert len(imported) == 1 and imported[0]["source"] == "csv" and imported[0]["details"]["unit"] == "mIU/L"
            print("PASS hosted import deduplication, laboratory unit and source provenance")
            for days, hours in ((0, 8), (1, 9), (8, 5), (9, 6)):
                create("sleep", "Fictional test sleep", {"hours": hours}, days)
            summary = checked(api.get("/api/v1/dashboard", headers=owner))
            pattern = next(item for item in summary["patterns"] if item["id"] == "sleep-hours-weekly")
            assert pattern["sample_size"] >= 4 and len(pattern["sources"]) >= 4
            assert entry["id"] not in {row["id"] for row in summary["visit_entries"]}
            print("PASS hosted verified numerical pattern, cited observations and private visit-note exclusion")
            if os.getenv("HERCIRCLE_TEST_INSIGHT_LLM") == "1":
                explanation = checked(api.post("/api/v1/dashboard/explain", headers=owner, json={"pattern_id": pattern["id"]}))
                assert explanation["text"] and explanation["source"] in {"groq", "verified"}
                print("PASS hosted insight explanation via", explanation["source"])
        finally:
            imported = checked(db.get("/rest/v1/hercircle_health_entries",
                params={"select": "id,version", "source_ref": f"eq.{nonce}"}, headers=owner))
            cleanup.update({row["id"]: row["version"] for row in imported})
            for identity, version in cleanup.items():
                result = api.delete(f"/api/v1/dashboard/entries/{identity}", params={"version": version}, headers=owner)
                checked(result, (204, 404))
            print("PASS temporary synthetic Phase 3 records cleaned up")


if __name__ == "__main__":
    main()
