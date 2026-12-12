"""Four bounded live calls using fictional observations."""
import asyncio
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from backend.audio import GroqProvider
from backend.prompt_manager import PromptManager
from backend.settings import Settings
from backend.voice_ai import completion, grounded, system_prompt
from backend.voice_schemas import Extraction, Reply


async def main():
    settings = Settings()
    bundle = PromptManager(Path("backend/prompts"), Path("backend/config/ai_settings.yaml"), hot_reload=False).current()
    config = bundle.settings
    key = settings.groq_api_key
    ai = GroqProvider(key.get_secret_value() if key else None, config.conversation.provider_timeout_seconds)
    try:
        sample = "Today I had hot flashes twice."
        audio = await ai.speak(sample, config.conversation, settings.tts_model or config.tts_model, config.voice)
        print("PASS Orpheus WAV adapter")
        text = await ai.transcribe(audio, "audio/wav", config.conversation, settings.stt_model or config.stt_model)
        assert "hot flashes" in text.lower()
        print("PASS Whisper adapter preserved the fictional symptom")
        model = settings.llm_model or config.llm_model
        result, _ = await completion(ai, model, system_prompt(bundle, ("base_system", "voice_companion", "safety_guidelines")),
                                     {"latest_patient_text": text}, Reply)
        assert result.disposition == "ordinary" and result.text.endswith("?")
        print("PASS GPT-OSS structured follow-up")
        fiction = {"id": "fictional-1", "text": "Today I had hot flashes twice. No night sweats this week."}
        draft, _ = await completion(ai, model, system_prompt(bundle, ("base_system", "symptom_extraction")),
                                    {"patient_turns": [fiction]}, Extraction)
        rows = grounded(draft.observations, [fiction])
        assert any(x.label.casefold() == "hot flashes" and x.presence == "present" and x.timing == "current" for x in rows)
        assert any(x.label.casefold() == "night sweats" and x.presence == "absent" for x in rows)
        assert all(x.severity is None for x in rows)
        print("PASS GPT-OSS separate grounded extraction, negation and unknown severity")
    finally:
        await ai.client.close()


if __name__ == "__main__":
    asyncio.run(main())
