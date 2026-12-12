"""End-of-check-in summary for Telegram, matching the web app's "What I picked up" review.

A Python port of the main branch's frontend/src/services/voiceAdapter.ts (toCheckIn, topicFor,
areasIn) and topic names from frontend/src/lib/labels.ts. Keep the rules in step with those files:
every point must quote her exact words, historical or unknown observations are left out, and
anything that fits no topic is not forced into one.
"""
import re

TOPICS = ("F1", "F2", "F3", "F4", "F5", "F6")
TOPIC_LABEL = {
    "F1": "Hot flashes or sweats",
    "F2": "Sleep trouble",
    "F3": "Mood changes",
    "F4": "Low energy or brain fog",
    "F5": "Body changes",
    "F6": "Sex, vaginal or bladder changes",
}

# Order matters: the first match wins. Patterns check her label, then her quoted words.
BY_WORDS = (
    ("F1", re.compile(r"hot flash|hot flush|flush|night sweat|sweat", re.I)),
    ("F6", re.compile(r"vagina|dryness|\bsex\b|libido|intercourse|bladder|urin|\bpee\b|leak", re.I)),
    ("F2", re.compile(r"sleep|insomnia|waking up|wake up|woke up|awake", re.I)),
    ("F4", re.compile(r"fog|forget|memory|concentrat|focus|tired|fatigue|exhaust|energy|drained|worn out|wiped out", re.I)),
    ("F3", re.compile(r"mood|irritab|short[- ]tempered|\btemper\b|annoy|anxi|sad|teary|cry|depress|angry|anger|rage|panic|snap", re.I)),
    ("F5", re.compile(r"ache|pain|joint|knee|headache|migraine|weight|breast|skin|hair|bloat|palpitation|dizz", re.I)),
)
BY_CATEGORY = {"mood": "F3", "cognition": "F4"}
IRRITABLE = re.compile(r"snap|irritab|short[- ]tempered|\btemper\b|annoy|lash(ing)? out", re.I)
AREA_WORDS = (
    ("work", re.compile(r"\bwork|\bjob\b|office|meeting|boss|cowork|colleague", re.I)),
    ("family", re.compile(r"famil|\bkids?\b|children|husband|wife|partner|\bmom\b|mother|daughter|\bson\b", re.I)),
    ("social", re.compile(r"friend|social|plans|party|dinner out|going out", re.I)),
    ("exercise", re.compile(r"\bgym\b|exercise|workout|\brun(ning)?\b|\bwalk|yoga|class", re.I)),
    ("home", re.compile(r"chores|cooking|housework|cleaning|errands|at home", re.I)),
)


def topic_for(o) -> str | None:
    """Which topic an observation belongs to, or None if none fits."""
    label, category = o.get("label") or "", o.get("category")
    if category in {"relationships", "daily_activity", "work"} and IRRITABLE.search(label):
        return "F3"
    if category not in {"symptom", "sleep", "mood", "cognition"}:
        return None
    words = f"{label} {o.get('evidence') or ''}"
    if category == "sleep":  # sweats reported under sleep still belong to hot flashes
        return "F1" if re.search(r"sweat|hot flash|flush", words, re.I) else "F2"
    if category in BY_CATEGORY:
        return BY_CATEGORY[category]
    for source in (label, words):
        for code, pattern in BY_WORDS:
            if pattern.search(source):
                return code
    return None


def areas_in(quote: str) -> list[str]:
    return [area for area, pattern in AREA_WORDS if pattern.search(quote)]


def picked_up(row) -> tuple[list[tuple[str, str]], list[str]]:
    """Topics she mentioned with the first quote for each, and the areas of life her words name."""
    lines = [t["text"] for t in row.get("turns", []) if t.get("text") and t.get("kind") == "ordinary"]
    evidence = {code: [] for code in TOPICS}
    present = dict.fromkeys(TOPICS, None)
    areas: list[str] = []
    for o in row.get("observations") or []:
        quote = o.get("evidence")
        if not quote or not any(quote in line for line in lines):
            continue  # every point must point at her exact words
        if o.get("presence") == "present":
            areas.extend(a for a in areas_in(quote) if a not in areas)
        code = topic_for(o)
        if not code or o.get("presence") == "unknown" or o.get("timing") == "historical":
            continue
        if o.get("presence") == "present":
            present[code] = True
        elif present[code] is None:
            present[code] = False
        if quote not in evidence[code]:
            evidence[code].append(quote)
    found = [(TOPIC_LABEL[code], evidence[code][0]) for code in TOPICS if present[code] is True]
    return found, areas


def area_words(areas: list[str]) -> str:
    return " and ".join("plans with friends" if area == "social" else area for area in areas)
