# Sol: project guide for Claude Code

Read [README.md](README.md) first: what the app does, the stack, how a check-in flows, and how to run it. The backend's own rules are in [AGENTS.md](AGENTS.md) and [SETUP.md](SETUP.md).

## Layout and ownership

- `frontend/`: Vite + React 18 + TypeScript, Coinbase Design System (CDS) components and charts. React is pinned to 18 because CDS / framer-motion 10 need it. Mobile web at ~390 px wide. Hash routes in `src/App.tsx`.
- `frontend/dev/voiceProxy.ts`: dev-only bridge to the backend. It signs in the demo patient on the server side and forwards an allowlist of `/api/v1` check-in calls. Live voice works only with `npm run dev`.
- `backend/`: FastAPI (Snehal's). Run from the repo root: `.venv/bin/uvicorn backend.main:create_app --factory --port 8000`. It reads the repo-root `.env`. Prompts are in `backend/prompts/*.md`, and models and conversation limits are in `backend/config/ai_settings.yaml`.
- `backend/telegram_checkin.py`: Telegram bot. It calls the same check-in routes in-process as the demo patient and starts only when `TELEGRAM_BOT_TOKEN` is set.
- `supabase/`: migrations and RLS tests. `scripts/`: seed, preflight and live smoke tests.

## Product rules

- Sol is clearly an AI companion. It speaks in first person and never poses as a person.
- Avoid "predict" or anything that sounds like a diagnosis. Frame findings as patterns and "worth mentioning to your doctor". Mark unverified health wording **[needs clinician check]**.
- Data uses the clinician topic codes F1–F6 and D1 (`frontend/src/data/types.ts`). Her words are primary: every data point carries her exact quote, and unknown values stay `null`, never invented.
- Numbers (trends, insights, the doctor summary) are calculated in code (`frontend/src/lib/`). The AI only puts them into words and never invents stats.
- Only her confirmation turns an extracted draft into health history.
- Supporters never see her words, transcripts or conversations with Sol. All supporter screens go through `frontend/src/lib/supportView.ts`. Sexual and bladder health is never shared.
- Supporter, doctor-summary and profile features run on client-side mock data (`localStorage`). The live check-in falls back to a recorded replay when the backend is unreachable.

## Security and data

- The repo is **public**. Secrets go only in the repo-root `.env` (gitignored). When you add a key, add its name with an empty value and a one-line comment to `.env.example`.
- Turn on the hook once per clone: `git config core.hooksPath .githooks`. Before committing, still check `git diff --cached` for anything that looks like a secret.
- Keys stay server-side. Never put them in frontend code, browser JS or URLs.
- Use made-up personas only: never real health data in code, fixtures, prompts, screenshots or demos.
- Don't commit copyrighted source files (for example PDFs in `reads/`, which is gitignored).

## Checks

```bash
.venv/bin/python -m pytest backend/tests
cd frontend && npm run build && npm run lint && npm run check:data   # Node 22+
```

## Git

- `main` must always run, because we demo from it. Use short-lived branches for anything bigger than a small fix.
- Ask before any push, merge or delete.
