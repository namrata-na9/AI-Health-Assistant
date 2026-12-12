"""Validate Supabase connectivity and isolate writes to the preflight fixture."""
from urllib.parse import urlsplit
from uuid import uuid4

import httpx
from supabase import create_client

from preflight import CheckError, Report, config, require

TABLE = "hercircle_preflight_probe"
BASELINE = "hercircle preflight fixture v1"
CANARY_ID = "d88f36b2-e208-4fbb-96b2-4d1d3fad1365"
CANARY = {"id": CANARY_ID, "label": BASELINE, "visible": True}


def run(report, values):
    url = values["SUPABASE_URL"].rstrip("/")
    publishable = values["SUPABASE_PUBLISHABLE_KEY"]
    secret = values["SUPABASE_SECRET_KEY"]
    if not url:
        report.show("Supabase checks", "SKIPPED", "missing project URL")
        return
    try:
        target = urlsplit(url)
        valid_url = (target.scheme == "https" and target.hostname
                     and not (target.username or target.password or target.path
                              or target.query or target.fragment))
    except ValueError:
        valid_url = False
    if not valid_url:
        report.show("Supabase project URL", "FAIL", "expected an HTTPS project origin")
        return

    with httpx.Client(base_url=url, timeout=15, trust_env=False) as http:
        def reach():
            response = http.get("/auth/v1/settings")
            require(response.status_code in (200, 401, 403),
                    f"unexpected HTTP {response.status_code}")
        reachable, _ = report.check("Supabase project reachability", reach)
        if not reachable:
            report.show("Supabase key, Auth, SDK, CRUD and RLS checks", "SKIPPED",
                        "project endpoint unreachable")
            return

        def auth(token):
            response = http.get("/auth/v1/settings", headers={"apikey": token})
            require(response.status_code == 200, f"HTTP {response.status_code}")
            require(isinstance(response.json().get("external"), dict),
                    "unexpected Auth settings response")

        public_ok = False
        if publishable:
            public_ok, _ = report.check("Supabase publishable key and Auth API",
                                        lambda: auth(publishable))
        else:
            report.show("Supabase publishable key and Auth API", "SKIPPED", "missing publishable key")

        def admin_auth():
            headers = {"apikey": secret}
            if not secret.startswith("sb_secret_"):
                headers["Authorization"] = f"Bearer {secret}"
            response = http.get(f"/auth/v1/admin/users/{uuid4()}", headers=headers)
            require(response.status_code == 404 and
                    response.json().get("error_code") == "user_not_found",
                    f"expected an authorized missing-user response, got HTTP {response.status_code}")

        secret_ok = False
        if secret:
            secret_ok, _ = report.check("Supabase server secret and Auth admin access", admin_auth)
        else:
            report.show("Supabase server secret", "SKIPPED", "missing optional server key")

        def fixture(key, role):
            client = create_client(url, key)
            try:
                rows = client.table(TABLE).select("*").eq("id", CANARY_ID).execute().data
            except Exception as exc:
                code = getattr(exc, "code", None)
                if code in ("PGRST205", "42P01", "42501"):
                    report.show(f"Supabase SDK {role} Data API connectivity", "PASS",
                                f"authenticated PostgREST response ({code})")
                if code in ("PGRST205", "42P01"):
                    raise CheckError(f"fixture missing ({code}); run the SQL in SETUP.md") from None
                if code == "42501":
                    raise CheckError("fixture permission denied (42501); check grants") from None
                raise
            report.show(f"Supabase SDK {role} Data API connectivity", "PASS")
            require(rows, "fixture canary missing or inaccessible; check SETUP.md")
            require(rows == [CANARY],
                    "canary differs from the expected synthetic row or has extra columns; inspect the fixture")
            return client

        anon = server = None
        if public_ok:
            _, anon = report.check("Supabase SDK public canary read",
                                   lambda: fixture(publishable, "public"))
        else:
            report.show("Supabase SDK public canary read", "SKIPPED", "publishable key check did not pass")
        if secret_ok:
            _, server = report.check("Supabase SDK server canary read",
                                     lambda: fixture(secret, "server"))
        else:
            report.show("Supabase SDK server canary read", "SKIPPED", "server key check did not pass")

        def keyless_read():
            result = http.get(f"/rest/v1/{TABLE}",
                              params={"select": "id", "id": f"eq.{CANARY_ID}"})
            require(result.status_code in (401, 403),
                    f"expected an unauthenticated denial, got HTTP {result.status_code}")

        report.check("Supabase rejects requests without an API key", keyless_read)
        if server is None:
            report.show("Supabase CRUD and unauthenticated RLS", "SKIPPED",
                        "server fixture access required")
            return

        row_id = str(uuid4())
        table = server.table
        def row(client):
            return client.table(TABLE).select("id,label").eq("id", row_id).execute().data

        def insert():
            response = table(TABLE).insert({"id": row_id, "label": "probe", "visible": False}).execute()
            require(len(response.data) == 1 and response.data[0]["id"] == row_id,
                    "insert did not return the probe")

        def update():
            result = table(TABLE).update({"label": "updated probe"}).eq("id", row_id).execute().data
            require(len(result) == 1 and result[0]["label"] == "updated probe"
                    and row(server) == [{"id": row_id, "label": "updated probe"}],
                    "update did not persist")

        def delete():
            deleted = table(TABLE).delete().eq("id", row_id).execute().data
            require(row(server) == [], "probe still present after cleanup")
            return deleted

        def anon_write_denied(method, payload, filtered):
            headers = {"apikey": publishable}
            if not publishable.startswith("sb_publishable_"):
                headers["Authorization"] = f"Bearer {publishable}"
            response = http.request(
                method, f"/rest/v1/{TABLE}", headers=headers, json=payload,
                params={"id": f"eq.{row_id}"} if filtered else None,
            )
            code = response.json().get("code") if response.status_code >= 400 else None
            require(response.status_code in (401, 403) and code == "42501",
                    f"expected Postgres permission denial (42501), got HTTP {response.status_code}")

        inserted = False
        try:
            inserted, _ = report.check("Supabase insert protected probe", insert)
            readable = False
            if inserted:
                readable, _ = report.check("Supabase read protected probe", lambda: require(
                    row(server) == [{"id": row_id, "label": "probe"}], "server cannot read probe"))
                report.check("Supabase update probe", update)
            else:
                report.show("Supabase probe read and update", "SKIPPED", "insert did not pass")
            if readable and anon:
                report.check("Supabase RLS hides protected row from unauthenticated client",
                             lambda: require(row(anon) == [], "protected probe visible to anon"))
                for label, method, payload, filtered in (
                    ("insert", "POST", {"id": row_id, "label": "probe", "visible": False}, False),
                    ("update", "PATCH", {"label": "updated probe"}, True),
                    ("delete", "DELETE", None, True),
                ):
                    report.check(f"Supabase anonymous {label} denied", lambda: anon_write_denied(
                        method, payload, filtered))
            else:
                report.show("Supabase unauthenticated RLS", "SKIPPED",
                            "requires a server-visible probe and an anonymous canary read")
        finally:
            def cleanup():
                deleted = delete()
                if inserted:
                    require(len(deleted) == 1 and deleted[0]["id"] == row_id,
                            "server delete did not return the previously inserted probe")
            report.check("Supabase delete probe and verify cleanup", cleanup)


if __name__ == "__main__":
    report = Report()
    run(report, config())
    raise SystemExit(report.exit_code())
