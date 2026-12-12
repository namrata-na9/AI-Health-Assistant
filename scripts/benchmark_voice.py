"""Explicit, bounded live benchmark using only existing fictional evaluation cases."""
import asyncio
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from time import perf_counter
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from backend.audio import GroqProvider, provider_call
from backend.prompt_manager import PromptManager
from backend.settings import Settings
from backend.voice_ai import completion, grounded, local_reply, system_prompt
from backend.voice_schemas import CheckinReply, Extraction
from backend.voice_timing import elapsed_ms


async def first_token_probe(ai, model, prompt, context):
    """Probe streamed structured output without changing the app's buffered requests."""
    started = perf_counter()
    stream = await provider_call(ai.client.chat.completions.create(
        model=model, stream=True, max_completion_tokens=380, reasoning_effort="low",
        messages=[{"role": "system", "content": prompt}, {"role": "user", "content": json.dumps(context)}],
        response_format={"type": "json_schema", "json_schema": {
            "name": "reply", "strict": True, "schema": CheckinReply.model_json_schema(),
        }},
    ))
    first, content = None, []
    async with stream:
        async for chunk in stream:
            for choice in chunk.choices:
                if choice.delta.content:
                    if first is None:
                        first = elapsed_ms(started)
                    content.append(choice.delta.content)
    return CheckinReply.model_validate_json("".join(content)), round(first), round(elapsed_ms(started))


async def main():
    settings = Settings()
    bundle = PromptManager(ROOT / "backend/prompts", ROOT / "backend/config/ai_settings.yaml", hot_reload=False).current()
    config = bundle.settings
    key = settings.groq_api_key
    ai = GroqProvider(key.get_secret_value() if key else None, config.conversation.provider_timeout_seconds)
    cases = json.loads((ROOT / "backend/evaluations/phase2.json").read_text())
    current = settings.llm_model or config.llm_model
    lighter = "openai/gpt-oss-20b"
    reply_prompt = system_prompt(bundle, ("base_system", "voice_companion", "daily_checkin", "safety_guidelines"))
    extract_prompt = system_prompt(bundle, ("base_system", "symptom_extraction"))
    try:
        models = {model.id for model in (await provider_call(ai.client.models.list())).data}
        for model in dict.fromkeys((current, lighter)):
            if model not in models:
                print(f"SKIPPED {model} catalogue entry missing", flush=True)
                continue
            for case in cases:
                try:
                    if "disposition" in case:
                        verdict = local_reply(case["text"])
                        passed = bool(verdict and verdict.disposition == case["disposition"])
                        print(f"{'PASS' if passed else 'FAIL'} local safety {case['id']}", flush=True)
                        continue
                    identifier = str(uuid4())
                    turn = {"id": identifier, "text": case["text"], "kind": "ordinary"}
                    started = perf_counter()
                    draft, _ = await completion(ai, model, extract_prompt, {"patient_turns": [turn]}, Extraction)
                    ms = round(elapsed_ms(started))
                    matching = [x for x in grounded(draft.observations, [turn])
                                if x.label.casefold() == case["label"].casefold()]
                    passed = (not matching if case.get("excluded") else any(
                        x.presence == case["presence"] and x.timing == case["timing"] and x.severity is None
                        for x in matching))
                    print(f"{'PASS' if passed else 'FAIL'} extraction {model} {case['id']} {ms} ms", flush=True)
                except Exception as exc:
                    print(f"FAIL extraction {model} {case['id']} {getattr(exc, 'code', type(exc).__name__)}", flush=True)
        with TemporaryDirectory() as directory:
            wav = Path(directory) / "fixture.wav"
            for case in cases[:3]:
                try:
                    subprocess.run(["say", "-o", str(wav), "--data-format=LEI16@24000", case["text"]],
                                   check=True, capture_output=True)
                    started = perf_counter()
                    text = await ai.transcribe(wav.read_bytes(), "audio/wav", config.conversation,
                                               settings.stt_model or config.stt_model)
                    print(f"PASS STT {case['id']} {round(elapsed_ms(started))} ms (includes provider upload)", flush=True)
                except Exception as exc:
                    print(f"FAIL STT {case['id']} {getattr(exc, 'code', type(exc).__name__)}", flush=True)
                    continue
                for model in dict.fromkeys((current, lighter)):
                    if model not in models:
                        continue
                    try:
                        started = perf_counter()
                        answer, _ = await completion(ai, model, reply_prompt, {"latest_patient_text": text}, CheckinReply)
                        print(f"{'PASS' if answer.disposition == 'ordinary' else 'FAIL'} buffered reply "
                              f"{case['id']} {model} {round(elapsed_ms(started))} ms", flush=True)
                        if model == current:
                            started = perf_counter()
                            await ai.speak(answer.text, config.conversation, settings.tts_model or config.tts_model, config.voice)
                            print(f"PASS TTS {case['id']} {round(elapsed_ms(started))} ms", flush=True)
                    except Exception as exc:
                        print(f"FAIL buffered or TTS {case['id']} {model} {getattr(exc, 'code', type(exc).__name__)}", flush=True)
                    try:
                        answer, first, total = await first_token_probe(ai, model, reply_prompt, {"latest_patient_text": text})
                        print(f"{'PASS' if answer.disposition == 'ordinary' else 'FAIL'} streaming probe "
                              f"{case['id']} {model} first={first} ms total={total} ms", flush=True)
                    except Exception as exc:
                        print(f"FAIL streaming probe {case['id']} {model} {getattr(exc, 'code', type(exc).__name__)}", flush=True)
    finally:
        await ai.client.close()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except Exception as exc:
        print(f"FAIL benchmark setup {getattr(exc, 'code', type(exc).__name__)}", file=sys.stderr)
        sys.exit(1)
