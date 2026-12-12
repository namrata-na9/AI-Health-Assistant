"""Deterministic, evidence-backed dashboard measures."""
from collections import defaultdict
from datetime import date, datetime, timedelta
from math import isfinite
import re
from statistics import mean, median

from backend.health_models import MODULE_KINDS

VOICE_KIND = {"mood": "mood", "cognition": "mood", "cycle": "period", "sleep": "sleep",
              "symptom": "symptom", "treatment": "treatment", "daily_activity": "quality_of_life",
              "work": "quality_of_life", "relationships": "quality_of_life", "support": "quality_of_life"}
SENSITIVE = ("sexual", "libido", "vagin", "intercourse", "urinar", "incontinence", "bladder", "pelvic")
ISO_DATE = re.compile(r"\b\d{4}-\d{2}-\d{2}\b")
SPOKEN_DATE = re.compile(r"\b(January|February|March|April|May|June|July|August|September|October|November|December) "
                         r"(\d{1,2})(?:st|nd|rd|th)?,? (\d{4})\b", re.I)
PERIOD_BOUNDARY = re.compile(r"\b(?:my )?period (started|began|ended|stopped)\b", re.I)


def explicit_period_boundary(observation):
    evidence = observation.get("evidence")
    if observation.get("presence") != "present" or not isinstance(evidence, str):
        return None
    boundaries = PERIOD_BOUNDARY.findall(evidence)
    iso, spoken = ISO_DATE.findall(evidence), SPOKEN_DATE.findall(evidence)
    if len(boundaries) != 1 or len(iso) + len(spoken) != 1:
        return None
    try:
        day = (date.fromisoformat(iso[0]) if iso else
               datetime.strptime(" ".join(spoken[0]), "%B %d %Y").date())
    except ValueError:
        return None
    field = "start_on" if boundaries[0].lower() in {"started", "began"} else "end_on"
    return field, day.isoformat()


def voice_entries(checkins):
    for checkin in checkins:
        for index, observation in enumerate(checkin.get("observations") or ()):
            if not isinstance(observation, dict):
                continue
            label = observation.get("label")
            kind = VOICE_KIND.get(observation.get("category"))
            if not kind or not isinstance(label, str) or not label.strip():
                continue
            lowered = label.casefold()
            if kind == "symptom" and any(term in lowered for term in ("night sweat", "fatigue", "insomnia")):
                kind = "sleep"
            if kind == "symptom" and any(term in lowered for term in ("brain fog", "concentration", "anxiety")):
                kind = "mood"
            values = {key: observation[key] for key in ("frequency", "duration", "onset", "details", "presence", "timing")
                      if observation.get(key) is not None}
            severity = observation.get("severity")
            if observation.get("severity_scale") == "0-10" and type(severity) is int and 0 <= severity <= 10:
                values["severity"] = severity
            boundary = explicit_period_boundary(observation) if kind == "period" else None
            if boundary:
                values[boundary[0]] = boundary[1]
            yield {"id": f"{checkin['id']}:{index}", "kind": kind, "label": label,
                   "observed_on": boundary[1] if boundary else None,
                   "created_at": checkin["confirmed_at"], "details": values, "source": "voice",
                   "private": any(term in lowered for term in SENSITIVE), "version": None}


def in_module(entry, module):
    return entry["kind"] in MODULE_KINDS[module] and (
        module != "cycle-hormones" or entry["kind"] != "lab" or entry["details"].get("category") == "hormonal"
    )


def cycle_summary(entries):
    starts = sorted({date.fromisoformat(entry["details"]["start_on"]) for entry in entries
                     if entry["kind"] == "period" and entry["details"].get("start_on")})
    return [{"start": start.isoformat(), "next_start": end.isoformat(), "days": (end - start).days}
            for start, end in zip(starts, starts[1:])]


def number(value):
    return type(value) in (int, float) and isfinite(value)


def daily_metric(entries, kind, field):
    grouped = defaultdict(list)
    for row in entries:
        if row["private"] or row["kind"] != kind or not row.get("observed_on"):
            continue
        value = row["details"].get(field)
        if number(value):
            grouped[row["observed_on"]].append((value, row["id"]))
    return {day: (mean(v for v, _ in rows), [id_ for _, id_ in rows]) for day, rows in grouped.items()}


def daily_snapshot(entries, today):
    yesterday = today - timedelta(days=1)
    sleep = daily_metric(entries, "sleep", "hours")
    mood = daily_metric(entries, "mood", "mood")
    energy = daily_metric(entries, "sleep", "energy")

    def point(day, metric):
        return round(metric[day][0], 1) if day in metric else None

    def day_summary(value):
        day = value.isoformat()
        rows = [row for row in entries if not row["private"] and row.get("observed_on") == day]
        logged_moods = [row for row in rows if row["kind"] == "mood" and number(row["details"].get("mood"))]
        latest = max(logged_moods, key=lambda row: (row.get("created_at", ""), row["id"]), default=None)
        symptoms = list(dict.fromkeys(row["label"] for row in rows if row["kind"] == "symptom"
                                      and row["details"].get("presence") != "absent"))
        return {"date": day, "mood": latest["details"]["mood"] if latest else None,
                "sleep_hours": point(day, sleep), "energy": point(day, energy), "symptoms": symptoms[:3]}

    week = []
    for offset in range(6, -1, -1):
        day = (today - timedelta(days=offset)).isoformat()
        week.append({"date": day, "mood": point(day, mood), "sleep_hours": point(day, sleep)})
    return {"yesterday": day_summary(yesterday), "today": day_summary(today), "week": week}


def build_patterns(entries, today):
    end = today.isoformat()
    week = (today - timedelta(days=6)).isoformat()
    baseline = (today - timedelta(days=13)).isoformat()
    month = (today - timedelta(days=29)).isoformat()
    patterns = []
    measures = [("sleep", "hours", "Sleep duration", "h"), ("mood", "mood", "Mood rating", "points"),
                ("symptom", "severity", "Symptom severity", "points"), ("sleep", "energy", "Energy rating", "points")]
    for kind, field, title, unit in measures:
        readings = daily_metric(entries, kind, field)
        recent = [row for day, row in readings.items() if week <= day <= end]
        prior = [row for day, row in readings.items() if baseline <= day < week]
        if len(recent) >= 2 and len(prior) >= 2:
            patterns.append({
                "id": f"{kind}-{field}-weekly", "title": title, "kind": "weekly_change", "unit": unit,
                "window_start": baseline, "window_end": end, "sample_size": len(recent) + len(prior),
                "values": {"this_week": round(mean(v for v, _ in recent), 2),
                           "previous_week": round(mean(v for v, _ in prior), 2),
                           "this_week_days": len(recent), "previous_week_days": len(prior)},
                "source_ids": [key for _, ids in recent + prior for key in ids],
            })
    sleep = daily_metric(entries, "sleep", "hours")
    mood = daily_metric(entries, "mood", "mood")
    pairs = sorted(day for day in sleep.keys() & mood.keys() if month <= day <= end)
    if len(pairs) >= 6:
        midpoint = median(sleep[day][0] for day in pairs)
        long_days = [day for day in pairs if sleep[day][0] >= midpoint]
        short_days = [day for day in pairs if sleep[day][0] < midpoint]
        if len(short_days) >= 2 and len(long_days) >= 2:
            patterns.append({
                "id": "sleep-mood", "title": "Sleep and mood on the same day", "kind": "association", "unit": "points",
                "window_start": month, "window_end": end, "sample_size": len(pairs),
                "values": {"typical_sleep_split_hours": round(midpoint, 2),
                           "mood_on_shorter_sleep_days": round(mean(mood[day][0] for day in short_days), 2),
                           "mood_on_other_days": round(mean(mood[day][0] for day in long_days), 2),
                           "shorter_sleep_days": len(short_days), "other_days": len(long_days)},
                "source_ids": [key for day in pairs for key in [*sleep[day][1], *mood[day][1]]],
            })
    for metric_kind, field, title, unit in [("sleep", "quality", "Night sweats and sleep quality", "points")]:
        metric = daily_metric(entries, metric_kind, field)
        flags = defaultdict(list)
        for row in entries:
            day, value = row.get("observed_on"), row["details"].get("night_sweats")
            if row["kind"] == "sleep" and not row["private"] and day in metric and type(value) is bool and month <= day <= end:
                flags[day].append((value, row["id"]))
        groups = {True: [], False: []}
        for day, reports in flags.items():
            values = {value for value, _ in reports}
            if len(values) == 1:
                groups[values.pop()].append((metric[day][0], set(metric[day][1] + [key for _, key in reports])))
        if min(map(len, groups.values())) >= 2:
            yes, no = groups[True], groups[False]
            patterns.append({
                "id": "night-sweats-sleep", "title": title, "kind": "association", "unit": unit,
                "window_start": month, "window_end": end, "sample_size": len(yes) + len(no),
                "values": {"quality_with_reported_sweats": round(mean(v for v, _ in yes), 2),
                           "quality_without_reported_sweats": round(mean(v for v, _ in no), 2),
                           "days_with_reported_sweats": len(yes), "days_without_reported_sweats": len(no)},
                "source_ids": sorted({key for _, ids in yes + no for key in ids}),
            })
    if len(patterns) < 8:
        add_timeline_patterns(patterns, entries, today)
    return patterns


def verified_wording(pattern):
    values = pattern["values"]
    if pattern["kind"] == "weekly_change":
        first, second = values["this_week"], values["previous_week"]
        context = "this week than in the previous week"
    elif pattern["id"] == "sleep-mood":
        first, second = values["mood_on_shorter_sleep_days"], values["mood_on_other_days"]
        context = "on shorter-sleep days than on other observed days"
    elif pattern["id"] == "night-sweats-sleep":
        first, second = values["quality_with_reported_sweats"], values["quality_without_reported_sweats"]
        context = "on days with reported night sweats than on days without"
    else:
        first, second = values["on_or_after_start"], values["before_start"]
        context = "on or after the logged start date than before it"
    direction = "higher" if first > second else "lower" if first < second else "equal"
    if direction == "equal":
        return direction, f'The two recorded averages for {pattern["title"].lower()} were the same.'
    return direction, f'The recorded average for {pattern["title"].lower()} was {direction} {context}.'


def add_timeline_patterns(patterns, entries, today):
    month = today - timedelta(days=29)
    severity = daily_metric(entries, "symptom", "severity")
    visible = [row for row in entries if not row["private"] and row.get("observed_on")]
    anchors = [row for row in visible if row["kind"] in {"period", "treatment"} and row["details"].get("start_on")]
    seen = set()
    for row in sorted(anchors, key=lambda item: item["details"]["start_on"], reverse=True):
        kind, day = row["kind"], row["details"]["start_on"]
        if kind in seen:
            continue
        anchor = date.fromisoformat(day)
        lower, upper = max(month, anchor - timedelta(days=7)), min(today, anchor + timedelta(days=6))
        before = [v for key, v in severity.items() if lower.isoformat() <= key < day]
        after = [v for key, v in severity.items() if day <= key <= upper.isoformat()]
        if len(before) < 2 or len(after) < 2:
            continue
        seen.add(kind)
        patterns.append({
            "id": f"symptoms-around-{kind}", "title": f"Symptom ratings around a logged {kind} start",
            "kind": "association", "unit": "points", "window_start": lower.isoformat(), "window_end": upper.isoformat(),
            "sample_size": len(before) + len(after),
            "values": {"before_start": round(mean(v for v, _ in before), 2),
                       "on_or_after_start": round(mean(v for v, _ in after), 2),
                       "days_before": len(before), "days_on_or_after": len(after)},
            "source_ids": [row["id"], *[key for _, ids in before + after for key in ids]],
        })
