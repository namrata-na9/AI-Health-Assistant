"""Seed synthetic Maya/Alex data through the same user-scoped API as the UI."""
import os

import httpx

from preflight import config

FIXTURES = (
    ("Could you take care of dinner tonight?", "meal", None),
    ("Could you help me pick up groceries this week?", "errand", None),
    ("Would you join me for a short walk?", "company", None),
    ("Could you take care of dinner this evening?", "meal", "very_helpful"),
    ("Could you check in with me after work?", "check_in", "somewhat_helpful"),
    ("Could you help me get to my appointment?", "ride", "very_helpful"),
)


def main():
    settings = config()
    password = os.getenv("HERCIRCLE_DEMO_PASSWORD")
    if not password:
        raise SystemExit("Load the private synthetic demo credentials.")
    base = os.getenv("HERCIRCLE_API_URL", "http://127.0.0.1:8000")
    address = "hercircle-demo-family@example.com"
    phase = "sign-in"
    try:
        with httpx.Client(timeout=30, trust_env=False) as client:
            def login(email):
                response = client.post(settings["SUPABASE_URL"] + "/auth/v1/token",
                                       params={"grant_type": "password"},
                                       headers={"apikey": settings["SUPABASE_PUBLISHABLE_KEY"]},
                                       json={"email": email, "password": password})
                response.raise_for_status()
                return response.json()["access_token"], response.json()["user"]["id"]

            patient, _ = login("hercircle-demo-patient@example.com")
            family, family_id = login(address)

            def api(token, path="", body=None, method="POST"):
                response = client.request(method, base + "/api/v1/support" + path,
                                          headers={"Authorization": f"Bearer {token}"}, json=body)
                if not response.is_success:
                    raise RuntimeError(f"HTTP {response.status_code}")
                return response.json()

            def get_circle():
                return api(patient, method="GET")

            phase = "connect demo accounts"
            circle = get_circle()
            matching = [row for row in circle["connections"] if row["recipient_id"] == family_id]
            accepted = next((row for row in matching if row["state"] == "accepted"), None)
            if not accepted:
                pending = next((row for row in matching if row["state"] == "pending"), None)
                if pending is None and matching:
                    raise RuntimeError("Existing declined or revoked invitation was preserved")
                invitation = pending or api(patient, "/invite", {"email": address, "relationship_type": "partner"})
                api(family, f"/invitations/{invitation['id']}/accept_invite")
                circle = get_circle()
                accepted = next(row for row in circle["connections"]
                                if row["recipient_id"] == family_id and row["state"] == "accepted")
            relationship = accepted["relationship_id"]
            phase = "seed requests and feedback"
            scope = "circle.requests.receive"
            grant = next((item for item in circle["permissions"]
                          if item["relationship_id"] == relationship and item["scope"] == scope), None)
            if grant and (grant["revoked_at"] or grant["expires_at"]):
                raise RuntimeError("Existing revoked or time-limited sharing preference was preserved")
            if not grant:
                api(patient, f"/invitations/{accepted['id']}/permission", {"scope": scope, "allowed": True}, "PUT")

            def new_draft(key, text):
                response = client.post(settings["SUPABASE_URL"] + "/rest/v1/rpc/hercircle_support_command",
                                       headers={"apikey": settings["SUPABASE_PUBLISHABLE_KEY"],
                                                "Authorization": f"Bearer {patient}"},
                                       json={"p_op": "draft", "p_data": {"action_key": key, "message": text}})
                response.raise_for_status()
                return response.json()["id"]

            for text, key, rating in FIXTURES:
                current = next((row for row in circle["actions"] if row["message"] == text
                                and row["relationship_id"] in (None, relationship)), None)
                action = current["id"] if current else new_draft(key, text)
                state = current["state"] if current else "draft"
                if state == "draft":
                    api(patient, "/share", {"id": action, "relationship_id": relationship, "message": text})
                    state = "shared"
                if rating and state == "shared":
                    api(family, f"/actions/{action}/accept_action")
                    state = "accepted"
                if rating and state == "accepted":
                    api(family, f"/actions/{action}/complete")
                    state = "completed"
                if rating and state == "completed" and not any(row["action_id"] == action for row in circle["feedback"]):
                    api(patient, f"/actions/{action}/feedback", {"rating": rating}, "PUT")
            phase = "seed preferences"
            if not circle["preferences"]:
                api(patient, "/preferences", {"preferred": ["meal", "listen"], "blocked": ["space"]}, "PUT")
    except (httpx.HTTPError, RuntimeError, KeyError, StopIteration) as exc:
        reason = str(exc) if isinstance(exc, RuntimeError) else type(exc).__name__
        raise SystemExit(f"FAIL {phase}: {reason}") from None
    print("PASS synthetic support circle fixtures")


if __name__ == "__main__":
    main()
