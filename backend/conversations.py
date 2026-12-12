"""Patient-owned conversation, review, speech, and confirmation routes."""
from contextlib import asynccontextmanager
from secrets import choice
from time import perf_counter
from uuid import UUID, uuid4

from fastapi import Request, Response

from backend.cartesia_voice import cartesia_response

from backend.repository import APIError
from backend.prompt_manager import checkin_lines, render_template
from backend.voice_ai import (PAUSE_NO, PAUSE_YES, RESTRICTED, URGENT, answered_frequency, answered_severity, checkin_shortcut,
                              grounded_checkin_step, ANYTHING_ELSE_ASK, IMPACT, NUMBER_ASK, STOP_NOW, wants_pause,
                              should_ask_frequency, supplement_symptoms,
                              completion, context_for, grounded, local_reply, speech_delivery, system_prompt)
from backend.voice_timing import elapsed_ms, set_timing
from backend.voice_schemas import CheckinReply, Confirmation, Extraction, Reply, TurnInput

TABLE = "hercircle_checkins"


QUESTION_STEPS = {"follow_up", "severity", "frequency"}


def in_sentence(focus):
    """'Brain fog' -> 'brain fog' inside Sol's question; leaves acronyms like 'UTI' alone."""
    return focus[:1].lower() + focus[1:] if focus and not focus[:2].isupper() else focus


def mount_conversations(app, settings, user, bundle, provider, limiter):
    from backend.voice import require_consent

    @asynccontextmanager
    async def using_ai(request):
        ai = provider(request)
        try:
            yield ai
        finally:
            await ai.client.close()

    async def get(repo, checkin):
        await repo.require_role("patient")
        rows = await repo.rows(TABLE, params={"id": f"eq.{checkin}", "patient_id": f"eq.{repo.actor}"})
        if not rows:
            raise APIError(404, "checkin_not_found", "This check-in was not found or has expired.")
        return rows[0]

    async def update(repo, row, payload):
        rows = await repo.rows(TABLE, method="PATCH",
                               params={"id": f"eq.{row['id']}", "version": f"eq.{row['version']}"},
                               json={**payload, "version": row["version"] + 1},
                               headers={"Prefer": "return=representation"})
        if not rows:
            raise APIError(409, "checkin_changed", "This check-in changed. Reload before continuing.")
        return rows[0]

    def require_active(row):
        if row["state"] != "active":
            raise APIError(409, "checkin_closed", "This check-in is already in review or complete.")

    async def reply(request, response, repo, text, turns, previous, consents, prompt_bundle):
        fixed = local_reply(text)
        if fixed:
            return fixed, None, None, False
        lines = checkin_lines(prompt_bundle.prompts["checkin_lines"].text)
        recent_replies = {turn["reply"].casefold() for turn in turns[-2:]}
        invitations = [line for line in lines["anything_else"] if line.casefold() not in recent_replies]
        invitation = choice(invitations or lines["anything_else"])
        flow = prompt_bundle.settings.conversation
        asked_total = sum(1 for t in turns if t.get("step") in QUESTION_STEPS)
        # Pause and continue later: offer once; yes saves what we have (review), no carries on
        if flow.offer_pause and previous == "pause_offer":
            if PAUSE_YES.match(text):
                return Reply(text=choice(lines["pause_yes"]), disposition="ordinary"), "review", None, False
            if PAUSE_NO.match(text):
                return Reply(text=choice(lines["pause_no"]), disposition="ordinary"), "follow_up", None, False
        # "Anything else?" is asked once: whatever she says next is kept, then Sol closes
        if (flow.close_after_anything_else and turns and previous != "pause_offer"
                and (previous == "anything_else" or ANYTHING_ELSE_ASK.search(turns[-1].get("reply") or ""))):
            return Reply(text=choice(lines["review"]), disposition="ordinary"), "review", None, False
        if (flow.offer_pause and (wants_pause(text) or STOP_NOW.search(text)) and previous != "pause_offer"
                and not any(t.get("step") == "pause_offer" for t in turns)):
            return Reply(text=choice(lines["pause_offer"]), disposition="ordinary"), "pause_offer", None, False
        shortcut = checkin_shortcut(previous, text)
        if shortcut == "anything_else" and previous == "severity" and flow.ask_frequency:
            last = turns[-1]
            focus = last.get("focus")
            if last.get("step") == "severity" and should_ask_frequency(focus, last["text"]):
                wording = render_template(choice(lines["frequency"]), {"focus": in_sentence(focus)})
                return Reply(text=wording, disposition="ordinary"), "frequency", focus, False
        if shortcut:
            return Reply(text=invitation if shortcut == "anything_else" else choice(lines[shortcut]),
                         disposition="ordinary"), shortcut, None, False
        config = prompt_bundle.settings
        limiter.take(repo.actor, "llm", config.conversation.turns_per_minute)
        history = (await repo.confirmed_context(config.conversation.recent_confirmed_records)
                   if any(c.purpose == "confirmed_history_context" and c.granted for c in consents) else [])
        context = context_for(turns, history, config.conversation, text)
        context.update(latest_patient_text=text, previous_step=previous,
                       questions_asked=asked_total, questions_left=max(0, flow.max_questions - asked_total))
        names = ("base_system", "voice_companion", "daily_checkin", "safety_guidelines")
        async with using_ai(request) as ai:
            started = perf_counter()
            answer, _ = await completion(ai, settings.llm_model or config.llm_model,
                                         system_prompt(prompt_bundle, names), context, CheckinReply)
            set_timing(response.headers, llm=elapsed_ms(started))
        if answer.disposition != "ordinary":
            return Reply(text=URGENT if answer.disposition == "urgent" else RESTRICTED,
                         disposition=answer.disposition), None, None, True
        step, focus = grounded_checkin_step(answer, previous, text)
        # Code sets the shape, the model writes the follow-ups: at least min_questions real follow-ups before
        # "anything else?", at most max_questions in all; one plain-words impact question; never a number
        follow_ups = [line for line in lines["follow_up"] if line.casefold() not in recent_replies] or lines["follow_up"]
        left = flow.max_questions - asked_total
        asked = sum(1 for t in turns if t.get("step") == "severity")
        if (step == "frequency" and not flow.ask_frequency) or (step == "severity" and (asked >= flow.clarify_questions_max or IMPACT.search(text))):
            step, focus = "follow_up", None
            answer = answer.model_copy(update={"text": choice(follow_ups)})
        if step in {"anything_else", "follow_up"} and asked_total < flow.min_questions and left > 0:
            if step == "anything_else" or ANYTHING_ELSE_ASK.search(answer.text):
                step, answer = "follow_up", answer.model_copy(update={"text": choice(follow_ups)})
        if step in QUESTION_STEPS and left <= 0:
            step, focus = "anything_else", None
        if step in {"severity", "frequency"}:
            wording = render_template(choice(lines[step]), {"focus": in_sentence(focus)})
        elif step == "anything_else" and (step != answer.step or answer.text.casefold() in recent_replies):
            wording = invitation
        elif step == "review":
            wording = choice(lines[step])
        else:
            wording = answer.text
        if NUMBER_ASK.search(wording):
            step, focus = ("follow_up", None) if left > 0 else ("anything_else", None)
            wording = choice(follow_ups) if left > 0 else invitation
        return Reply(text=wording, disposition="ordinary"), step, focus, True

    def turn(text, source, answer):
        return {"id": str(uuid4()), "text": text, "source": source,
                "reply": answer.text, "kind": answer.disposition}

    def prompt_versions(prompt_bundle):
        return {name: prompt.sha256 for name, prompt in prompt_bundle.prompts.items()}

    @app.post("/api/v1/conversations", status_code=201)
    async def start(request: Request, repo: user):
        await repo.require_role("patient")
        await require_consent(repo, "conversational_ai")
        await repo.rows("rpc/hercircle_purge_my_checkins", method="POST", json={})
        prompt_bundle = bundle(request)
        answer = Reply(text=choice(checkin_lines(prompt_bundle.prompts["checkin_lines"].text)["symptoms"]),
                       disposition="ordinary")
        rows = await repo.rows(TABLE, method="POST",
                               json={"turns": [{**turn("", "intro", answer), "step": "symptoms"}],
                                     "prompt_versions": prompt_versions(prompt_bundle)},
                               headers={"Prefer": "return=representation"})
        return rows[0]

    @app.get("/api/v1/conversations/{checkin}")
    async def read(checkin: UUID, repo: user):
        return await get(repo, checkin)

    @app.post("/api/v1/conversations/{checkin}/turns", status_code=201)
    async def append(checkin: UUID, payload: TurnInput, request: Request, response: Response, repo: user):
        row = await get(repo, checkin)
        require_active(row)
        consents = await require_consent(repo, "conversational_ai")
        if len(row["turns"]) >= 13:
            raise APIError(409, "turn_limit", "This check-in is full. Finish to review its observations.")
        prompt_bundle = bundle(request)
        previous = next((item["step"] for item in reversed(row["turns"]) if item.get("step")), None)
        if previous == "review":
            raise APIError(409, "checkin_review_ready", "This check-in is ready to review.")
        answer, step, focus, used_provider = await reply(
            request, response, repo, payload.text, row["turns"], previous, consents, prompt_bundle)
        if used_provider:
            await require_consent(repo, "conversational_ai")
        versions = {"conversation_" + str(row["version"]): prompt_bundle.prompts["voice_companion"].sha256}
        saved_turn = {**turn(payload.text, payload.source, answer), "step": step}
        if focus:
            saved_turn["focus"] = focus
        if step == "frequency" and previous == "severity" and not used_provider:
            saved_turn["frequency_for"] = row["turns"][-1]["id"]
        return await update(repo, row, {
            "turns": [*row["turns"], saved_turn],
            "prompt_versions": {**row["prompt_versions"], **versions},
        })

    @app.post("/api/v1/conversations/{checkin}/turns/{turn_id}/speech")
    async def speech(checkin: UUID, turn_id: UUID, request: Request, repo: user):
        row = await get(repo, checkin)
        await require_consent(repo, "voice_processing")
        selected = next((t for t in row["turns"] if t["id"] == str(turn_id)), None)
        if not selected:
            raise APIError(404, "turn_not_found", "That reply is no longer available.")
        config = bundle(request).settings
        limiter.take(repo.actor, "tts", config.conversation.tts_requests_per_minute)
        async def validate():
            await require_consent(repo, "voice_processing")

        streamed = await cartesia_response(request.headers.get("accept", ""), settings, config, selected["reply"], validate)
        if streamed is not None:
            return streamed
        model = settings.tts_model or config.tts_model
        text = speech_delivery(selected["reply"], selected["kind"], model, selected.get("step"))
        async with using_ai(request) as ai:
            started = perf_counter()
            audio = await ai.speak(text, config.conversation, model, config.voice)
        await require_consent(repo, "voice_processing")
        response = Response(audio, media_type="audio/wav")
        set_timing(response.headers, tts=elapsed_ms(started))
        return response

    @app.post("/api/v1/conversations/{checkin}/finish")
    async def finish(checkin: UUID, request: Request, response: Response, repo: user):
        row = await get(repo, checkin)
        if row["state"] == "review":
            return row
        require_active(row)
        await require_consent(repo, "conversational_ai")
        prompt_bundle = bundle(request)
        config = prompt_bundle.settings
        # Each line carries the question it answers, so "more of a nuisance" can rate the symptom asked about
        material, asked = [], None
        for item in row["turns"]:
            if item["text"] and item["kind"] == "ordinary":
                material.append({"id": item["id"], "text": item["text"], **({"answering": asked} if asked else {})})
            asked = item.get("reply")
        observations = []
        if material:
            limiter.take(repo.actor, "extraction", config.conversation.turns_per_minute)
            async with using_ai(request) as ai:
                # Batch older turns too, holding each extraction call to the configured context budget.
                batch, size = [], 0
                extracted = []
                started = perf_counter()
                for item in material:
                    item_size = len(item["text"].encode()) + 100
                    if batch and size + item_size > config.conversation.max_input_tokens - 1000:
                        output, _ = await completion(ai, settings.llm_model or config.llm_model,
                            system_prompt(prompt_bundle, ("base_system", "symptom_extraction")),
                            {"patient_turns": batch}, Extraction, retries=1)
                        extracted.extend(output.observations)
                        batch, size = [], 0
                    batch.append(item)
                    size += item_size
                output, _ = await completion(ai, settings.llm_model or config.llm_model,
                    system_prompt(prompt_bundle, ("base_system", "symptom_extraction")),
                    {"patient_turns": batch}, Extraction, retries=1)
                extracted.extend(output.observations)
                set_timing(response.headers, extraction=elapsed_ms(started))
            seen = set()
            selected = []
            supported = grounded(extracted, row["turns"], daily=True)
            for item in supplement_symptoms(row["turns"], supported):
                key = (item.category, item.label.casefold(), item.presence, item.timing)
                if key not in seen:
                    selected.append(item)
                    seen.add(key)
                if len(selected) == 24:
                    break
            scored = answered_severity(row["turns"], selected)
            observations = [item.model_dump() for item in answered_frequency(row["turns"], scored)]
        await require_consent(repo, "conversational_ai")
        return await update(repo, row, {
            "state": "review", "observations": observations,
            "prompt_versions": {**row["prompt_versions"],
                                "finish_extraction": prompt_bundle.prompts["symptom_extraction"].sha256},
        })

    @app.get("/api/v1/drafts/{checkin}")
    async def draft(checkin: UUID, repo: user):
        row = await get(repo, checkin)
        if row["state"] != "review":
            raise APIError(404, "draft_not_found", "No pending review was found.")
        return row

    @app.post("/api/v1/drafts/{checkin}/confirm")
    async def confirm(checkin: UUID, payload: Confirmation, repo: user):
        await repo.require_role("patient")
        return await repo.rows("rpc/hercircle_confirm_checkin", method="POST",
                               json={"p_id": str(checkin), "p_version": payload.version,
                                     "p_observations": [item.model_dump() for item in payload.observations]})

    @app.post("/api/v1/drafts/{checkin}/discard", status_code=204)
    async def discard(checkin: UUID, repo: user):
        await repo.require_role("patient")
        await repo.rows(TABLE, method="DELETE", params={"id": f"eq.{checkin}", "state": "neq.confirmed"})
        return Response(status_code=204)

    from backend.playground import mount_playground
    mount_playground(app, settings, bundle, using_ai, limiter)
