# Sol: a midlife health companion

Sol is a low-effort voice and text check-in that helps women in their 30s and older notice early signs of perimenopause. She can walk into her doctor's office with a clear, dated history in her own words. It was built at **FemHack Dallas 2026**.

> **Prototype for a hackathon.** Sol is not a medical device and does not give medical advice, diagnose or predict anything. Every person and every health record in this repo is made up.

<p align="center">
  <img src="docs/media/walkthrough.gif" alt="Walkthrough: a hands-free check-in with Sol, the review of what Sol picked up, then Home, Trends and the supporter view" width="300">
  <br>
  <sub><a href="docs/media/walkthrough.mp4">Watch the full walkthrough (MP4, 1 min)</a>. Recorded from the built app in replay mode with made-up data.</sub>
</p>

## What it does

Perimenopause symptoms are vague and start years early. They are easy to dismiss and easy to forget by the time of an appointment, and symptom-tracking apps are crowded and quickly abandoned. Sol takes a different approach. **Sol checks in with her** by voice call, typed chat or Telegram, listens, and turns what she says into a structured history. Each data point is tied to a quote of her exact words.

| For her | What she gets |
|---|---|
| **Check-in** | A short, warm conversation by voice or text. Sol asks a few follow-ups, then shows **What I picked up**, a quote for each topic. She can rate how much each one bothered her or skip it. |
| **Home** | One next action (today's check-in) and one insight calculated in code, for example "worth mentioning to your doctor" when a topic shows up in 3 of her last 4 check-ins. |
| **Trends** | One line per topic over the weeks (hot flashes, sleep, mood, energy and brain fog, body, sexual and bladder health), with period weeks marked. The summaries are written in words and never invent a cause. |
| **Check-ins** | Every check-in in her own words. Tapping a topic highlights the exact phrase it came from. |
| **Notes for your appointment** | A one-page, printable doctor summary in a clinical tone. Sol pre-selects topics and she can add or remove any of them. |
| **Your circle** | She invites a partner, friend or family member by link and chooses per person what they see. Supporters get a sense of how she has been and ideas for how to help. **They never see her words, transcripts or conversations with Sol.** |

### Screenshots

| Home | Live check-in | Trends | Doctor notes |
|---|---|---|---|
| <img src="docs/media/home.png" width="190" alt="Home screen with today's check-in card"> | <img src="docs/media/live-checkin.png" width="190" alt="Live check-in conversation with Sol"> | <img src="docs/media/trends.png" width="190" alt="Trends: what bothered her most over 4 weeks"> | <img src="docs/media/doctor-notes.png" width="190" alt="Notes for her appointment"> |

| Check-ins | Check-in detail | Supporter view | Profile |
|---|---|---|---|
| <img src="docs/media/checkins.png" width="190" alt="List of past check-ins in her words"> | <img src="docs/media/checkin-detail.png" width="190" alt="One check-in shown as a conversation"> | <img src="docs/media/supporter-view.png" width="190" alt="What a supporter sees: trends and ideas, no words"> | <img src="docs/media/profile.png" width="190" alt="Profile: about you, circle and channels"> |

Printable doctor summary: [screen](docs/previews/doctor-summary-screen.png) · [print](docs/previews/doctor-summary-print.png)

## Tech stack

| Layer | Technology |
|---|---|
| **Frontend** (`frontend/`) | React 18, TypeScript, Vite, [Coinbase Design System](https://cds.coinbase.com/) components and charts, framer-motion. Mobile web (~390 px wide). Hash routing. |
| **Dev voice bridge** (`frontend/dev/voiceProxy.ts`) | Vite dev-server plugin. It signs in the demo patient on the server side and forwards an allowlist of check-in calls, so no keys reach the browser. |
| **Backend** (`backend/`) | Python 3.12, FastAPI, Pydantic v2, httpx, ReportLab (PDF reports). Prompts are editable Markdown in `backend/prompts/`. Model and conversation settings are in `backend/config/ai_settings.yaml`. |
| **Database and auth** (`supabase/`) | Supabase Auth and Postgres with row-level security. SQL migrations are in `supabase/migrations/`. |
| **AI** | Groq: Whisper `whisper-large-v3-turbo` for speech-to-text and `openai/gpt-oss-120b` for conversation and symptom extraction. Cartesia `sonic-3.6` streams Sol's voice as PCM, with Groq Orpheus as the fallback voice. |
| **Telegram** (`backend/telegram_checkin.py`) | Optional bot that runs the same check-in by text, through polling or a webhook. |
| **Tests** | pytest (backend, mocked providers). Node data and adapter checks for the frontend. oxlint. |

## How it works

```mermaid
flowchart LR
  subgraph Browser["Her phone (Vite app)"]
    UI[Check-in screen] -->|mic audio / text| Bridge
  end
  subgraph Dev["Vite dev server"]
    Bridge[voiceProxy<br/>server-side sign-in<br/>allowlisted routes]
  end
  TG[Telegram chat] -->|polling / webhook| Bot[telegram_checkin.py]
  Bridge -->|/api/v1/...| API[FastAPI backend]
  Bot -->|same routes, in-process| API
  API -->|STT, LLM| Groq[(Groq)]
  API -->|streaming TTS| Cartesia[(Cartesia)]
  API -->|auth + RLS| DB[(Supabase<br/>Auth + Postgres)]
```

### One check-in, step by step

1. **Start.** She taps **Start** and the app calls `POST /conversations`. Sol's opening line comes back and is spoken through Cartesia (`.../turns/{id}/speech`, streamed PCM).
2. **Talk.** The mic opens hands-free. A pause ends her turn (turn detection in the browser), the audio goes to `POST /voice/transcriptions` (Whisper), and the text goes to `POST /conversations/{id}/turns`. The **code** decides the step (follow-up, "anything else?", close, or an offer to pause). The model only writes the wording. The recorder is suspended while Sol speaks, so it never hears itself.
3. **Finish.** When she says she's done, taps **Finish**, or Sol closes, the app calls `POST /conversations/{id}/finish`. The LLM extracts observations as strict, Pydantic-validated JSON. An observation is kept only if its quote matches her words exactly, and unknown values stay `null`.
4. **Review and save.** **What I picked up** shows each topic with her quote, plus an optional "how much did it bother you" rating. The check-in is saved through `POST /drafts/{id}/confirm`, with an undo window that calls `.../discard`. Only her confirmation turns a draft into health history.
5. **Use it.** Trends, the Home insight and the doctor summary are calculated in code from confirmed check-ins (`frontend/src/lib/`). The AI never invents numbers.

### Privacy model

- **Keys stay on the server.** The browser never holds an API key or the demo password. The dev bridge and the backend read them from the repo-root `.env`.
- **Supporters never see her words.** Every supporter screen is built by a single function (`frontend/src/lib/supportView.ts`), which shows only what her chosen sharing level allows. Sexual and bladder health is never shared.
- **Consent and authorization are enforced in FastAPI and in Postgres RLS**, not only in the UI. Raw audio isn't stored.

### Demo mode vs. live mode

The frontend runs fully on **mock data** (`frontend/src/data/maya.json`, Maya, a made-up 44-year-old). The check-in has two engines:

- **Live:** the real FastAPI backend, through the dev bridge. This needs `npm run dev`, the backend and `.env`.
- **Replay:** one real recorded session played back hands-free, with Sol's recorded voice. It is used automatically when the backend is unreachable, so the demo always works. To force it, open `#/start/replay` (or `#/start/live`), or press and hold **Check-in** in the header. A filled dot means live and a hollow dot means replay.

Supporter features and the doctor summary run on the client with mock data. **Reset demo** at the bottom of Profile clears local demo state.

## Run locally

### Prerequisites

- Node.js **22+** (Vite 8 does not run on Node 18)
- Python **3.12** (only for live voice and Telegram)
- A Supabase project, plus Groq and Cartesia keys (only for live voice)

### 1. Clone and turn on the secret check

```bash
git clone https://github.com/rashmivr-umich/Midlife-health-FemHack.git
cd Midlife-health-FemHack
git config core.hooksPath .githooks   # blocks commits with .env files or anything that looks like a key
```

### 2. Frontend only (mock data and replay, no keys needed)

```bash
cd frontend
npm install
npm run dev          # http://localhost:5173. Use a phone-sized viewport in dev tools.
```

### 3. Live voice (optional)

```bash
cp .env.example .env                      # fill in the values; see the comments in the file
python3.12 -m venv .venv
.venv/bin/pip install -r backend/requirements.txt
# apply supabase/migrations/*.sql to your Supabase project, then create the made-up demo accounts
# (asks for a demo-only password unless HERCIRCLE_DEMO_PASSWORD is exported in your shell):
.venv/bin/python scripts/seed_demo.py --apply
.venv/bin/uvicorn backend.main:create_app --factory --port 8000
# in another terminal
cd frontend && npm run dev
```

The check-in screen then shows **Live with Sol** with a filled dot. If something is missing, it says which `.env` names are missing and falls back to replay. Backend preflight and live smoke tests are described in [SETUP.md](SETUP.md).

### 4. Telegram check-in (optional)

Create a bot with [@BotFather](https://t.me/BotFather) and set `TELEGRAM_BOT_TOKEN` (and the demo patient's email and password) in `.env`. The bot starts with the backend and polls by default. For a public URL, set `TELEGRAM_MODE=webhook` and `TELEGRAM_WEBHOOK_SECRET`, then point Telegram at `/api/v1/telegram/webhook`. Commands: `/start`, `/new`, `/done`. Wording lives in `backend/prompts/telegram_lines.md`.

### Checks

```bash
.venv/bin/python -m pytest backend/tests      # backend, providers mocked
cd frontend && npm run build && npm run lint && npm run check:data
```

## Repository layout

```
frontend/            Vite + React app (her app, supporter view, doctor summary)
  src/screens/       one file per screen
  src/lib/           trends, insights, doctor summary, support view: all calculated in code
  src/services/      API and voice engines (live / replay), mock health and sharing services
  src/data/          mock persona (maya.json), recorded replay session, types
  dev/voiceProxy.ts  dev-only bridge to the backend
backend/             FastAPI app: check-ins, voice, health dashboard, support, clinical, employer, Telegram
  prompts/           editable Markdown prompts and fixed lines
  config/            ai_settings.yaml (models, voice, conversation limits)
  tests/             pytest suite
supabase/            SQL migrations, seed accounts, RLS tests
scripts/             seed, preflight and live smoke-test scripts (made-up data only)
docs/                product, architecture, database, API and test docs; README media
```

Further reading: [Product requirements](docs/PRODUCT_REQUIREMENTS.md) · [Architecture](docs/ARCHITECTURE.md) · [Database design](docs/DATABASE_DESIGN.md) · [API contracts](docs/API_CONTRACTS.md) · [Test plan](docs/TEST_PLAN.md)

## Secrets

- Secrets live only in the repo-root `.env`. `.env`, `.env.*` (except `.env.example`), key files, and local bot data (`.telegram/`, `*.sqlite3`) are all gitignored.
- `.env.example` lists every variable by name with empty values. When you add a key, add its name and a one-line comment there.
- The pre-commit hook (`.githooks/pre-commit`) blocks staged `.env` files and common key formats (Groq, Cartesia, Supabase, JWTs, Telegram bot tokens and others).
- If a key is ever committed, rotate it right away. The repo is public, so deleting the commit isn't enough.

## Health data

Use only made-up personas. Never put real people's health information in code, mock data, prompts, screenshots or demos.

## Team

| Name | Role |
|---|---|
| Rashmi | Product / UX design, frontend |
| Namrata | Backend (FastAPI, Supabase, voice AI), Telegram bot |
| Snehal | Backend (FastAPI, Supabase, voice AI), Telegram bot |
