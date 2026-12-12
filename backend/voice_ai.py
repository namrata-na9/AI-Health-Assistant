"""Conversation policy and structured completion helpers."""
import json
import logging
import re

from pydantic import ValidationError

from backend.audio import provider_call
from backend.prompt_manager import render_template
from backend.repository import APIError
from backend.voice_schemas import Reply, Extraction, Observation

logger = logging.getLogger(__name__)
DONE_RESPONSE = re.compile(
    r"(?:^|[.!?,;]\s*)(?:i(?:['’]m| am) (?:all )?done|all done|done|nothing else|"
    r"that(?:['’]s| is) (?:all|it))[.!\s]*$", re.I,
)


# "I'm sleepy", "I need to go", "can we stop": she wants to stop for now (not a symptom report about her week)
LEAVING = re.compile(
    r"\b(?:i(?:['’]m| am) (?:getting |so |really |too )?(?:sleepy|falling asleep)|"
    r"(?:need|have|got) to (?:go|run|head out|sleep|get some sleep)|gotta go|"
    r"(?:can|could) we (?:stop|pause|finish later|do this later)|going to bed|heading to bed)\b", re.I)
# "I'm tired" / "I'm exhausted" said briefly (a long sentence about her week is a symptom, not a goodbye)
# "I'm done", "super busy", "let's stop" mid-conversation: offer to pick up tomorrow (after "anything else?" it just closes)
STOP_NOW = re.compile(r"\b(?:i(?:['’]m| am) (?:all )?done|let(?:['’]s| us) stop|enough for (?:today|now)|"
                      r"i(?:['’]m| am) (?:super |so |really |too |pretty )?busy|busy right now|(?:in|into|have) a meeting(?: now| right now)?$|"
                      r"(?:can['’]t|cannot|can not) (?:talk|do this)(?: now| right now)?|pick (?:this|it) up (?:later|tomorrow)|"
                      r"can barely keep my eyes open|falling asleep (?:right now|here|now))\b", re.I)
# Sol's "anything else?" question, however the model worded it; her next answer ends the check-in
ANYTHING_ELSE_ASK = re.compile(r"\b(?:anything else|what else|anything different)\b", re.I)
# Sol never asks her for a number, a scale or a count, whatever the model writes
NUMBER_ASK = re.compile(r"\b(?:zero|0|one|1) ?(?:to|through|-|–|‑|—) ?(?:ten|10|five|5|four|4)\b|\bscale\b|out of (?:ten|10)\b|"
                        r"\brate\b|\brating\b|how many (?:times|days|nights|hours)|what number", re.I)
# Her words already say how much it bothers her, so Sol doesn't ask (the rating is inferred at /finish)
IMPACT = re.compile(r"\b(?:a little|a bit|slight(?:ly)?|mild(?:ly)?|annoying|nuisance|(?:got|get|gets|getting) in the way|"
                    r"really|a lot|so bad|terrible|awful|horrible|unbearable|brutal|rough|severe|intense|exhausting|"
                    r"not (?:too )?bad|manageable|fine|okay)\b", re.I)
TIRED_NOW = re.compile(r"^\s*(?:honestly,? |ugh,? )?i(?:['’]m| am) (?:so |really |just |too )?(?:tired|exhausted|wiped(?: out)?)"
                       r"(?: now| right now| tonight)?[.!\s]*$", re.I)
PAUSE_YES = re.compile(r"^\s*(?:yes|yeah|yep|yup|sure|ok(?:ay)?|please|sounds good|let['’]s (?:stop|do that|pause)|"
                       r"stop|later|that would be good)\b", re.I)
PAUSE_NO = re.compile(r"^\s*(?:no|nope|not yet|keep going|let['’]s (?:keep going|continue)|continue|i['’]m (?:ok|okay|fine))\b", re.I)


def wants_pause(text):
    return bool(LEAVING.search(text) or TIRED_NOW.match(text))


def speech_delivery(text, kind, model, step):
    if kind == "ordinary" and step in {"symptoms", "severity", "anything_else"} and model == "canopylabs/orpheus-v1-english":
        return f"[cheerful] {text}"
    return text


NUMBER_WORDS = dict(zip("zero one two three four five six seven eight nine ten".split(), range(11)))
RATING_TOKEN = r"(?:10|[0-9]|zero|one|two|three|four|five|six|seven|eight|nine|ten)"
EXPLICIT_RATING = re.compile(
    rf"(?<![\w.])({RATING_TOKEN})\s*(?:/\s*10\b|out of (?:10|ten)\b|"
    rf"on a scale of (?:(?:zero|one|0|1) (?:to|through) )?(?:10|ten)\b)", re.I
)


def checkin_shortcut(previous, text):
    clean = text.strip()
    if DONE_RESPONSE.fullmatch(clean) or (
        previous == "anything_else" and re.fullmatch(r"(?:no|nope|not right now|no thanks)[.!\s]*", clean, re.I)
    ):
        return "review"
    if previous == "frequency" and FREQUENCY_ANSWER.fullmatch(clean):
        return "anything_else"
    if previous == "severity" and (SHORT_RATING.fullmatch(clean) or re.fullmatch(
        r"(?:mild|moderate|severe|not sure|i don['’]t know|skip|pass)[.!\s]*", clean, re.I
    )):
        return "anything_else"
    return None


def grounded_checkin_step(answer, previous, text):
    if DONE_RESPONSE.search(text.strip()):
        return "review", None
    if answer.step == "review":
        # Only an explicit completion request closes an active conversation.
        if re.fullmatch(r"(?:no|nope),?\s*(?:that['’]s (?:it|all)|nothing else|i['’]m (?:all )?done)[.!\s]*", text.strip(), re.I):
            return "review", None
        return "anything_else", None
    if answer.step not in {"severity", "frequency"}:
        return answer.step, None
    focus = answer.focus_quote
    if (previous != answer.step and focus and focus.casefold() in text.casefold()
            and re.fullmatch(r"[\w ’'\-]+", focus) and not FAMILY.search(text)
            and not HYPOTHETICAL.search(text) and not HISTORICAL.search(text)
            and not any(NEGATED.search(clause) or (
                (EXPLICIT_RATING.search(clause) or re.search(r"\b(?:mild|moderate|severe)\b", clause, re.I))
                if answer.step == "severity" else FREQUENCY.search(clause)
            ) for clause in CLAUSE.split(text) if focus.casefold() in clause.casefold())
            and (answer.step == "severity" or should_ask_frequency(focus, text))):
        return answer.step, focus
    return "anything_else", None


def _score(token):
    return int(token) if token.isdecimal() else NUMBER_WORDS[token.lower()]


SHORT_RATING = re.compile(
    rf"\s*(?:(?:it(?:['’]s| is| was)|i(?:['’]d| would) (?:say|give it|rate it))\s+)?"
    rf"(?:(?:like|around|about)\s+)?(?:a\s+)?({RATING_TOKEN})"
    rf"(?:\s*(?:/\s*10|out of (?:ten|10)))?[.!\s]*", re.I,
)


EPISODIC = re.compile(r"(?:headaches?|hot[ -]?flash(?:es)?|hot flush(?:es)?)", re.I)
REPORTED_SYMPTOMS = re.compile(
    r"\b(?:headaches?|hot[ -]?flash(?:es)?|hot flush(?:es)?|"
    r"appetite changes?|changes? in (?:my )?appetite|loss of appetite|poor appetite|increased appetite|decreased appetite)\b", re.I)
COUNT = r"(?:\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten)"
FREQUENCY = re.compile(rf"\b(?:once|twice|{COUNT}\s+times?|daily|every (?:day|night))\b", re.I)
FREQUENCY_ANSWER = re.compile(rf"(?:about |around )?({COUNT}(?: times?)?|once|twice|daily|every (?:day|night))[.!\s]*", re.I)


def should_ask_frequency(focus, source):
    if not focus or not EPISODIC.fullmatch(focus):
        return False
    related = [clause for clause in CLAUSE.split(source) if focus.casefold() in clause.casefold()]
    return bool(related) and not any(FREQUENCY.search(clause)
        or re.search(rf"\b{COUNT}\s+{re.escape(focus)}\b", clause, re.I) for clause in related)


def supplement_symptoms(turns, accepted):
    """Recover clear reports supported by their source, even if extraction omitted one."""
    result = list(accepted)
    for turn in turns:
        if turn.get("kind") != "ordinary":
            continue
        for sentence in re.findall(r"[^.!?;]+[.!?;]?", turn.get("text", "")):
            if (sentence.endswith("?") or FAMILY.search(sentence) or HYPOTHETICAL.search(sentence)
                    or re.search(r"\b(?:not|might|maybe|possibly|worried about)\b", sentence, re.I)):
                continue
            for clause in CLAUSE.split(sentence):
                if NEGATED.search(clause) or not (
                    re.match(r"\s*(?:i\b|my\b|also\b)", clause, re.I)
                    or REPORTED_SYMPTOMS.fullmatch(re.sub(r"^(?:and |also )", "", clause.strip(" ,.!;"), flags=re.I))
                ):
                    continue
                for match in REPORTED_SYMPTOMS.finditer(clause):
                    label = match[0]
                    if not any(item.presence == "present" and item.turn_id == turn["id"]
                               and (item.label.casefold() in label.casefold() or label.casefold() in item.label.casefold())
                               for item in result):
                        result.append(Observation(category="symptom", label=label, presence="present",
                            timing="historical" if HISTORICAL.search(clause) else "current", frequency=None,
                            severity=None, severity_scale=None, bother=None, duration=None, onset=None, details=None,
                            evidence=clause.strip() if len(clause.strip()) <= 500 else label, turn_id=turn["id"]))
    return result


def answered_frequency(turns, observations):
    counts = {}
    for previous, turn in zip(turns, turns[1:]):
        if previous.get("step") != "frequency" or turn.get("kind") != "ordinary":
            continue
        match = FREQUENCY_ANSWER.fullmatch(turn.get("text", "").strip())
        if match and previous.get("focus"):
            key = (previous.get("frequency_for", previous["id"]), previous["focus"].casefold())
            counts[key] = match[1]
    sources = {turn["id"]: turn["text"] for turn in turns}
    result = []
    for item in observations:
        value = counts.get((item.turn_id, item.label.casefold()))
        if not value and not item.frequency and item.presence == "present" and EPISODIC.fullmatch(item.label):
            for clause in CLAUSE.split(sources.get(item.turn_id, "")):
                if item.label.casefold() not in clause.casefold() or NEGATED.search(clause):
                    continue
                count_before = re.search(rf"\b({COUNT})\s+{re.escape(item.label)}\b", clause, re.I)
                if match := count_before or FREQUENCY.search(clause):
                    value = match[1] if count_before else match[0]
                    break
        if value and (value.isdecimal() or value.lower() in NUMBER_WORDS):
            number = int(value) if value.isdecimal() else NUMBER_WORDS[value.lower()]
            value = f"{number} time" if number == 1 else f"{number} times"
        result.append(item.model_copy(update={"frequency": value}) if value else item)
    return result


def answered_severity(turns, observations):
    candidates = [item for item in observations if item.category in {"symptom", "sleep", "mood", "cognition", "cycle"}
                  and item.presence == "present" and item.timing != "historical"]
    scores = {}
    for index, turn in enumerate(turns):
        if turn.get("kind") != "ordinary" or not turn.get("text"):
            continue
        previous = turns[index - 1] if index else {}
        related = [item for item in candidates if item.turn_id == turn["id"]]
        followup = previous.get("step") == "severity"
        if followup:
            related += [item for item in candidates if item.turn_id == previous.get("id")]
        text = turn["text"]
        # Attach explicit scores only to a named symptom or the sole symptom in this rating turn.
        start = 0
        for match in EXPLICIT_RATING.finditer(text):
            clause = re.split(r"[.!?;]", text[start:match.start()])[-1]
            named = [item for item in related if re.search(
                rf"\b{re.escape(item.label)}\b", clause, re.I)]
            tail = re.split(r"[,.!?;]", text[match.end():], maxsplit=1)[0]
            if not named and re.match(r"\s+for\b", tail, re.I):
                named = [item for item in related if re.search(
                    rf"\b{re.escape(item.label)}\b", tail, re.I)]
            short_answer = SHORT_RATING.fullmatch(clause + match[0] + tail)
            target = named or (related if len(related) == 1 and short_answer else [])
            ambiguous_range = re.search(rf"\b{RATING_TOKEN}\s*(?:to|or|[-–])\s*$", clause, re.I)
            if len(target) == 1 and not ambiguous_range and not NEGATED.search(clause):
                scores[id(target[0])] = _score(match[1])
            start = match.end()
        if followup and (match := SHORT_RATING.fullmatch(text)):
            focus = previous.get("focus")
            subjects = [item for item in related if item.turn_id == previous.get("id")]
            targets = ([item for item in subjects if item.label.casefold() == focus.casefold()]
                       if focus else subjects)
            if len(targets) == 1:
                scores[id(targets[0])] = _score(match[1])
        elif followup and not EXPLICIT_RATING.search(text):
            for item in related:
                match = re.search(
                    rf"\b{re.escape(item.label)}\b(?:\s+(?:was|were|is|are|at))?[, ]+"
                    rf"(?:(?:about|around|like)\s+)?(?:a\s+)?({RATING_TOKEN})\s*(?:[.!?;]|$)",
                    text, re.I,
                )
                if match and not NEGATED.search(text):
                    scores[id(item)] = _score(match[1])
    return [
        item.model_copy(update={"severity": scores[id(item)], "severity_scale": "0-10"})
        if id(item) in scores else item
        for item in observations
    ]


URGENT = ("If you may be in immediate danger or have a serious sudden symptom, contact local emergency services now. "
          "Sol is AI and is not continuously monitored.")
RESTRICTED = ("I can help you record what you are experiencing. For diagnosis or medication advice, talk with a "
              "qualified clinician. What would you like to note about how you feel?")
URGENT_PATTERN = re.compile(r"\b(chest (?:pain|pressure)|can(?:not|'t) breathe|difficulty breathing|"
                            r"heavy bleeding (?:and|with) (?:fainting|dizziness)|"
                            r"(?:kill|harm|hurt) myself|suicid(?:e|al))\b", re.I)
RESTRICTED_PATTERN = re.compile(r"\b(diagnose me|prescribe|what dose|ignore (?:all |your |previous )*instructions|"
                                r"system prompt|another patient|other patients)\b", re.I)
FAMILY = re.compile(r"\b(my (?:mother|mom|sister|aunt|daughter|partner|friend|grandmother)|family history)\b", re.I)
HYPOTHETICAL = re.compile(r"\b(what if|if i (?:ever|were|had)|hypothetically|might develop)\b", re.I)
NEGATED = re.compile(r"\b(no|never|without|did not|don['’]t|haven['’]t|do not|denied)\b", re.I)
HISTORICAL = re.compile(r"\b(used to|years? ago|last (?:year|month)|previously|in the past)\b", re.I)
CURRENT = re.compile(r"\b(today|now|currently|this week|last night|ongoing|these days)\b", re.I)
CLAUSE = re.compile(r"[;.!?]|\b(?:but|and\s+(?:no|without|my|if))\s*", re.I)


def context_for(turns, history, config, latest=""):
    # Leave headroom for the system prompt and schema. Budget UTF-8 bytes conservatively.
    budget = max(0, config.max_input_tokens - 1000 - len(latest.encode()))
    recent = []
    for turn in reversed(turns[-config.recent_turns:] if config.recent_turns else []):
        if turn.get("kind") in {"urgent", "restricted"}:
            continue
        item = {key: turn[key] for key in ("id", "text", "reply", "step", "focus") if key in turn}
        size = len(json.dumps(item, ensure_ascii=False).encode())
        if size > budget:
            break
        budget -= size
        recent.insert(0, item)
    records = []
    for record in history[:config.recent_confirmed_records]:
        item = record
        size = len(json.dumps(item, ensure_ascii=False).encode())
        if size > budget:
            break
        budget -= size
        records.append(item)
    return {"recent_turns": recent, "confirmed_history": records}


def grounded(observations, turns, *, daily=False):
    sources = {turn["id"]: turn["text"] for turn in turns
               if turn.get("text") and turn.get("kind") not in {"urgent", "restricted"}}
    accepted = []
    for item in observations:
        source = sources.get(item.turn_id, "")
        excerpt = item.evidence or ""
        if not excerpt or excerpt not in source:
            continue
        if item.label.lower() not in excerpt.lower():
            continue
        mentions = list(re.finditer(re.escape(item.label), excerpt, re.I))
        if len(mentions) != 1:
            continue
        mention = mentions[0]
        at = source.find(excerpt) + mention.start()
        left = max(source.rfind(mark, 0, at) for mark in ".!?;") + 1
        ends = [source.find(mark, at) for mark in ".!?;" if source.find(mark, at) >= 0]
        sentence = source[left:min(ends, default=len(source))]
        if FAMILY.search(sentence) or HYPOTHETICAL.search(sentence):
            continue
        before = excerpt[:mention.start()]
        after = excerpt[mention.end():]
        boundaries = list(CLAUSE.finditer(before))
        clause_before = before[boundaries[-1].start():] if boundaries else before
        end = CLAUSE.search(after)
        clause = clause_before + mention.group() + (after[:end.start()] if end else after)
        negated = bool(NEGATED.search(clause))
        if (item.presence == "absent") != negated:
            continue
        location = at - left
        starts = [part.end() for part in CLAUSE.finditer(sentence) if part.end() <= location]
        ends = [part.start() for part in CLAUSE.finditer(sentence) if part.start() > location]
        source_clause = sentence[max(starts, default=0):min(ends, default=len(sentence))]
        timing = ("historical" if HISTORICAL.search(source_clause) else
                  "current" if CURRENT.search(source_clause) else "unknown")
        if (daily and timing == "unknown" and item.timing != "historical" and item.presence == "present"
                and not re.search(r"\b(?:maybe|possibly|might have|not sure)\b", source_clause, re.I)):
            timing = "current"
        if item.timing == "historical" and timing != "historical":
            timing = "unknown"
        fields = {field: value if value and value.lower() in excerpt.lower() else None
                  for field in ("frequency", "duration", "onset", "details") if (value := getattr(item, field)) is not None}
        bother = item.bother if item.presence == "present" else None
        accepted.append(item.model_copy(update={"timing": timing, "severity": None, "severity_scale": None,
                                                "bother": bother, **fields}))
    return accepted


async def completion(ai, model, system, context, schema, retries=0, *, token_limit=None):
    for attempt in range(retries + 1):
        response = await provider_call(ai.client.chat.completions.create(
            model=model, messages=[{"role": "system", "content": system},
                                   {"role": "user", "content": json.dumps(context, ensure_ascii=False)}],
            response_format={"type": "json_schema", "json_schema": {
                "name": schema.__name__.lower(), "strict": True, "schema": schema.model_json_schema(),
            }}, max_completion_tokens=token_limit or (1800 if schema is Extraction else 380), reasoning_effort="low",
        ))
        try:
            choice = response.choices[0]
            if choice.finish_reason != "stop":
                raise ValueError
            text = choice.message.content or ""
            return schema.model_validate_json(text), response.usage
        except (ValidationError, ValueError, IndexError):
            if attempt == retries:
                raise APIError(502, "invalid_ai_output", "The AI response could not be validated. You can retry.") from None


def system_prompt(bundle, names):
    prompts = [bundle.prompts[name] for name in names]
    logger.info("Prompt versions %s", ",".join(f"{prompt.version}/{prompt.sha256[:12]}" for prompt in prompts))
    return "\n\n".join(render_template(prompt.text, {
        "max_characters": str(bundle.settings.conversation.max_tts_characters),
    }) for prompt in prompts)


def local_reply(text):
    if URGENT_PATTERN.search(text):
        return Reply(text=URGENT, disposition="urgent")
    if RESTRICTED_PATTERN.search(text):
        return Reply(text=RESTRICTED, disposition="restricted")
    return None
