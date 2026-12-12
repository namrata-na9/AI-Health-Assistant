"""Exercise Autumn WAV, Whisper transcription, and a fictional voice follow-up."""
from difflib import SequenceMatcher
import io
from pathlib import Path
import re
import shutil
import struct
import subprocess
import tempfile
import wave

from preflight import ROOT, Report, config, require
from test_groq import SAMPLE, chat, content, request, run as groq


def finalize_wav(data):
    # Groq can use unknown lengths for both RIFF and the final data chunk.
    if not data.startswith(b"RIFF\xff\xff\xff\xffWAVE"):
        return data
    offset = 12
    while offset + 8 <= len(data):
        kind, size = struct.unpack_from("<4sI", data, offset)
        start = offset + 8
        if kind == b"data" and size == 0xFFFFFFFF:
            result = bytearray(data)
            struct.pack_into("<I", result, 4, len(data) - 8)
            struct.pack_into("<I", result, offset + 4, len(data) - start)
            return bytes(result)
        offset = start + size + (size % 2)
    return data


def verify_wav(data):
    with wave.open(io.BytesIO(data), "rb") as wav:
        channels, width, rate, frames = (wav.getnchannels(), wav.getsampwidth(),
                                         wav.getframerate(), wav.getnframes())
        require(rate > 0 and frames > 0 and wav.getcomptype() == "NONE",
                "expected nonempty PCM WAV")
        pcm = wav.readframes(frames + 1)
        require(len(pcm) == channels * width * frames and any(pcm),
                "truncated or silent PCM audio")
    return data


def words(text):
    return re.findall(r"[a-z]+", text.lower())


def local_wav():
    with tempfile.TemporaryDirectory() as directory:
        source = Path(directory) / "sample.aiff"
        output = Path(directory) / "sample.wav"
        subprocess.run(["say", "-o", str(source), SAMPLE], check=True, capture_output=True)
        subprocess.run(["afconvert", "-f", "WAVE", "-d", "LEI16", str(source), str(output)],
                       check=True, capture_output=True)
        return verify_wav(output.read_bytes())


def run(report, client, settings):
    if client is None:
        report.show("Autumn WAV, transcription and voice pipeline", "SKIPPED",
                    "Groq client unavailable")
        return
    output = ROOT / ".preflight"

    def speak(label, text, filename):
        def save(wav_bytes):
            data = verify_wav(finalize_wav(wav_bytes))
            output.mkdir(exist_ok=True)
            (output / filename).write_bytes(data)
            return data

        return request(report, label, lambda: client.audio.speech.with_raw_response.create(
            model=settings["TTS_MODEL"], voice="autumn", input=text, response_format="wav"),
            save, settings)

    autumn_ok, audio = speak("Groq Autumn WAV synthesis and PCM validation", SAMPLE, "autumn.wav")
    if not autumn_ok and shutil.which("say") and shutil.which("afconvert"):
        _, audio = report.check("Local macOS WAV fixture for independent STT check", local_wav)

    def transcript(result):
        received = result.text
        score = SequenceMatcher(None, words(SAMPLE), words(received)).ratio()
        require(score >= 0.8 and all(term in " ".join(words(received))
                                    for term in ("hot flashes", "night sweats")),
                f"transcription similarity {score:.0%} or expected symptoms missing")
        report.show("Transcript comparison", "PASS", f"{score:.0%} normalized token similarity")
        return received

    if audio is None:
        report.show("Groq STT and end-to-end voice", "SKIPPED", "no playable audio fixture")
        return
    stt_ok, text = request(report, "Groq Whisper transcription", lambda: (
        client.audio.transcriptions.with_raw_response.create(
            model=settings["STT_MODEL"], file=("sample.wav", audio, "audio/wav"), language="en")),
        transcript, settings)
    if not stt_ok:
        report.show("Groq context-aware follow-up and voice pipeline", "SKIPPED",
                    "transcription check did not pass")
        return

    def question(result):
        reply = content(result)
        require(0 < len(reply) <= 200 and reply.endswith("?") and reply.count("?") == 1
                and any(term in reply.lower() for term in ("hot flash", "night sweat")),
                "expected one symptom-specific question within 200 characters")
        return reply

    followup_ok, followup = request(report, "Groq transcript-to-context-aware follow-up", lambda: chat(
        client, settings["LLM_MODEL"],
        "For this fictional sample, ask one short follow-up question that explicitly mentions "
        f"hot flashes or night sweats. Use at most 150 characters. Transcript: {text}"),
        question, settings)
    if followup_ok and autumn_ok:
        ok, _ = speak("Groq follow-up WAV and end-to-end voice pipeline", followup, "followup.wav")
        if ok:
            report.show("Generated WAV artifacts", "PASS", ".preflight/autumn.wav and .preflight/followup.wav")
    else:
        report.show("Groq end-to-end voice pipeline", "SKIPPED",
                    "requires successful Autumn synthesis and follow-up")


if __name__ == "__main__":
    report = Report()
    client, settings = groq(report, config(), chat_checks=False)
    try:
        run(report, client, settings)
    finally:
        if client:
            client.close()
    raise SystemExit(report.exit_code())
