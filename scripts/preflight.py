"""Run local checks and optionally the hosted integration smoke tests."""
import argparse
import importlib
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
MODELS = {
    "STT_MODEL": "whisper-large-v3-turbo",
    "LLM_MODEL": "openai/gpt-oss-120b",
    "TTS_MODEL": "canopylabs/orpheus-v1-english",
}
KEYS = ("GROQ_API_KEY", "SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY",
        "SUPABASE_SECRET_KEY", *MODELS)
IMPORTS = ("fastapi", "uvicorn", "groq", "supabase", "pydantic",
           "pydantic_settings", "dotenv", "python_multipart", "httpx",
           "reportlab", "pytest", "pytest_asyncio")


class Report:
    def __init__(self):
        self.failed = False

    def show(self, name, status, detail=""):
        self.failed |= status == "FAIL"
        print(f"{status:7} {name}" + (f" | {detail}" if detail else ""), flush=True)

    def check(self, name, action):
        try:
            result = action()
        except Exception as exc:
            self.show(name, "FAIL", str(exc) if isinstance(exc, CheckError)
                      else type(exc).__name__)
            return False, None
        self.show(name, "PASS")
        return True, result

    def exit_code(self):
        return int(self.failed)


class CheckError(Exception):
    pass


def require(condition, message):
    if not condition:
        raise CheckError(message)


def config():
    from dotenv import dotenv_values

    values = {}
    for name in (".env", ".env.local"):
        values.update(dotenv_values(ROOT / name, interpolate=False, verbose=False))
    values.update({key: os.environ[key] for key in KEYS if key in os.environ})
    return {key: (values.get(key) or "").strip() for key in KEYS}


def local(report):
    for name, command in {
        "Node.js": ["node", "--version"], "npm": ["npm", "--version"],
        "Python": [sys.executable, "--version"],
        "pip": [sys.executable, "-m", "pip", "--version"],
        "Git": ["git", "--version"], "FFmpeg": ["ffmpeg", "-version"],
    }.items():
        if not shutil.which(command[0]):
            report.show(name, "SKIPPED" if name == "FFmpeg" else "FAIL", "missing from PATH")
            continue
        result = subprocess.run(command, capture_output=True, text=True)
        lines = result.stdout.splitlines()
        report.show(name, "PASS" if result.returncode == 0 else "FAIL",
                    lines[0] if lines else "version command failed")
        if name == "Node.js" and result.returncode == 0 and lines:
            supported = lines[0].startswith(("v22.", "v24."))
            report.show("Node.js supported LTS baseline", "PASS" if supported else "FAIL")
    report.show("Python >= 3.12", "PASS" if sys.version_info >= (3, 12) else "FAIL")
    report.show("Active virtual environment", "PASS" if sys.prefix != sys.base_prefix else "FAIL")
    if shutil.which("npm"):
        resolved = subprocess.run(["npm", "ls", "--depth=0"], cwd=ROOT / "frontend",
                                  capture_output=True).returncode == 0
        report.show("Frontend dependency tree", "PASS" if resolved else "FAIL",
                    "" if resolved else "run npm --prefix frontend ci")
    else:
        report.show("Frontend dependency tree", "SKIPPED", "npm unavailable")
    for module in IMPORTS:
        report.check(f"Import {module}", lambda: importlib.import_module(module))
    for port in (3000, 3001, 8000, 8001, 54321, 54322):
        def bind():
            with socket.socket() as listener:
                listener.bind(("127.0.0.1", port))
        report.check(f"IPv4 loopback bind {port}", bind)

    tracked = subprocess.run(["git", "ls-files", "--", ".env*", ":(exclude).env.example"],
                             cwd=ROOT, capture_output=True) if shutil.which("git") else None
    if tracked is None or tracked.returncode:
        report.show("Git tracking", "SKIPPED", "Git repository unavailable")
    else:
        ignored = all(subprocess.run(["git", "check-ignore", "-q", "--", name],
                                     cwd=ROOT).returncode == 0
                      for name in (".env", ".env.local", ".env.production"))
        report.show("Git secret exclusion", "PASS" if ignored and not tracked.stdout else "FAIL")
    try:
        values = config()
    except ImportError:
        report.show("Credential presence", "SKIPPED", "python-dotenv unavailable")
    else:
        for key, value in values.items():
            status = "PASS" if value else ("SKIPPED" if key == "SUPABASE_SECRET_KEY" else "FAIL")
            report.show(key, status, "configured" if value else "missing")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", help="run hosted smoke tests")
    args = parser.parse_args()
    report = Report()
    local(report)
    if args.live:
        try:
            from test_groq import run as groq
            from test_supabase import run as supabase
            from test_voice_pipeline import run as voice
        except ImportError:
            report.show("Hosted checks", "SKIPPED", "install requirements first")
        else:
            values = config()
            supabase(report, values)
            client, models = groq(report, values)
            try:
                voice(report, client, models)
            finally:
                if client:
                    client.close()
    return report.exit_code()


if __name__ == "__main__":
    sys.modules["preflight"] = sys.modules[__name__]
    sys.exit(main())
