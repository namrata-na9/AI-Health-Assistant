"""Load deterministic fictional health history for the existing Maya Demo account."""
import argparse
import csv
from datetime import date, timedelta
import io
import json
import os

import httpx

from preflight import config
from test_phase3_hosted import checked

EMAIL = "hercircle-demo-patient@example.com"
NAMESPACE = "maya-fictional-v1"


def dataset(as_of: date):
    output = io.StringIO()
    writer = csv.DictWriter(output, fieldnames=("kind", "observed_on", "label", "details", "private", "source_ref"))
    writer.writeheader()

    def day(ago):
        return (as_of - timedelta(days=ago)).isoformat()

    def add(key, kind, ago, label, private=False, **details):
        writer.writerow({"kind": kind, "observed_on": day(ago), "label": label, "details": json.dumps(details),
                         "private": str(private).lower(), "source_ref": f"{NAMESPACE}-{key}"})

    for ago, flow, duration in [(77, "moderate", 4), (46, "heavy", 5), (12, "moderate", 4)]:
        add(f"period-{ago}", "period", ago, "Period", start_on=day(ago), end_on=day(ago - duration),
            flow=flow, irregular=ago == 12)
    add("spotting", "period", 6, "Light spotting", spotting=True, flow="light")

    for ago in range(20, -1, -1):
        sweats = ago % 3 == 1
        hours = round((6.0 if ago >= 7 else 7.3) + (ago % 4) * 0.2 - (0.9 if sweats else 0), 1)
        mood = min(9, int(hours) + (ago % 2))
        severity = (5 if ago >= 7 else 3) + (ago % 3)
        add(f"sleep-{ago}", "sleep", ago, "Overnight sleep", hours=hours, quality=max(1, int(hours) - int(sweats)),
            interruptions=3 if sweats else 1, night_sweats=sweats, fatigue=8 - mood, energy=mood,
            **({"impact": "Woke up warm and needed time to fall back asleep."} if sweats else {}))
        add(f"mood-{ago}", "mood", ago, "Daily mood and focus", mood=mood, stress=6 - ago % 3,
            brain_fog=7 - mood if mood < 7 else 0, concentration=min(9, mood + 1),
            **({"impact": "Took extra time to concentrate during an afternoon meeting."} if ago in (8, 3) else {}))
        add(f"flashes-{ago}", "symptom", ago, "Hot flashes", severity=severity, frequency="Twice that day" if ago % 2 else "Once that day",
            duration="A few minutes", **({"impact": "Paused during a meeting to cool down."} if ago in (12, 5) else {}))

    add("joints", "symptom", 4, "Morning joint stiffness", severity=4, duration="About 30 minutes")
    add("headache", "symptom", 2, "Afternoon headache", severity=3, duration="About one hour")
    add("private-urinary", "symptom", 5, "Urinary urgency", True, domain="urinary", severity=3,
        notes="Fictional private entry for the privacy view.")
    add("hrt", "treatment", 11, "Fictional HRT patch record", start_on=day(11), end_on=day(3),
        route="Transdermal", dosage="Not recorded", experience="Kept a daily symptom diary during this recorded interval.",
        side_effects="Reported mild skin irritation on one day.")
    add("estradiol-early", "lab", 42, "Estradiol", category="hormonal", value=32, unit="pg/mL",
        lab_source="Fictional lab report", reference_text="No reference range supplied in this demo.")
    add("estradiol-current", "lab", 8, "Estradiol", category="hormonal", value=41, unit="pg/mL",
        lab_source="Fictional lab report", reference_text="No reference range supplied in this demo.")
    add("tsh", "lab", 8, "TSH", category="thyroid", value=2.1, unit="mIU/L",
        lab_source="Fictional lab report", reference_low=0.4, reference_high=4.0)
    add("support-work", "quality_of_life", 9, "Work and rest", work="Needed a short break after a poor night of sleep.",
        daily_activities="Moved a demanding task to the morning.", support_needs="Would appreciate help with evening errands.")
    add("support-home", "quality_of_life", 3, "Support at home", relationships="Talked with a partner about sharing chores.",
        perceived_support=7, support_needs="A check-in after difficult nights would help.")
    return output.getvalue()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--as-of", type=date.fromisoformat, required=True, help="Anchor the fictional history to YYYY-MM-DD.")
    args = parser.parse_args()
    password = os.getenv("HERCIRCLE_DEMO_PASSWORD")
    if not password:
        raise SystemExit("Load the private demo credentials before seeding.")
    values = config()
    with (httpx.Client(base_url=values["SUPABASE_URL"], trust_env=False, timeout=15,
                       headers={"apikey": values["SUPABASE_PUBLISHABLE_KEY"]}) as auth,
          httpx.Client(base_url=os.getenv("HERCIRCLE_API_URL", "http://127.0.0.1:8000"),
                       trust_env=False, timeout=30) as api):
        session = checked(auth.post("/auth/v1/token", params={"grant_type": "password"},
                                    json={"email": EMAIL, "password": password}))
        headers = {"Authorization": "Bearer " + session["access_token"]}
        result = checked(api.post("/api/v1/dashboard/import", headers=headers,
                                  json={"format": "csv", "content": dataset(args.as_of)}))
        print("Maya's fictional history:", result)
        summary = checked(api.get("/api/v1/dashboard", headers=headers))
        print("Dashboard entries by module, including any existing entries:", summary["counts"])
        print("Verified insight titles:", [pattern["title"] for pattern in summary["patterns"]])
        if result["conflicts"] or not all(summary["counts"].values()):
            raise SystemExit("Some records were preserved as conflicts or a module is empty.")


if __name__ == "__main__":
    main()
