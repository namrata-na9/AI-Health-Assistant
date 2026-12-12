# HerCircle development preflight

Use Python 3.12 and Node.js 24 LTS. The preflight also accepts Node.js 22 LTS. FFmpeg is optional since the smoke test uses PCM WAV directly. Ports 3000 and 3001 are frontend candidates, 8000 and 8001 are backend candidates, and 54321 and 54322 are Supabase local defaults. The port probe tests IPv4 loopback availability at the time it runs.

From the workspace root, activate the provisioned project-local runtimes if present.

```sh
export PATH="$PWD/.tools/node/bin:$PATH"
source .venv/bin/activate
```

On another machine with runtimes already on PATH, create the environment with `python3.12 -m venv .venv` and activate it. Install and check dependencies.

```sh
python -m pip install -r requirements.txt
python -m pip check
npm --prefix frontend ci
npm --prefix frontend run build
npm --prefix frontend run typecheck
npm --prefix frontend run shadcn -- info
python scripts/preflight.py
```

If Turbopack reports a worker-port permission error, use `npm --prefix frontend run build -- --webpack`.

Use `npm --prefix frontend run dev` to start the placeholder at localhost:3000. The frontend has no service credentials. Keep the root `.env` and `.env.local` private. For a new setup, copy `.env.example` to `.env` and fill it in. The scripts read `.env`, overlay `.env.local`, then prefer variables exported in the shell. Explicit blanks clear earlier values. Review `git status` and `git check-ignore .env .env.local` when the workspace is part of a repository.

## Supabase fixture

Run this once in the intended project’s SQL Editor if the table is missing. The transaction fails if the table already exists. If that happens, verify its schema, grants and canary before running the smoke test. The canary is public and contains only a fixed test label. A separate transient row is readable with the server key and hidden from an unauthenticated client using the publishable key.

```sql
begin;

create table public.hercircle_preflight_probe (
  id uuid primary key,
  label text not null,
  visible boolean not null default false
);

alter table public.hercircle_preflight_probe enable row level security;
revoke all on table public.hercircle_preflight_probe from public, anon, authenticated, service_role;
grant select on table public.hercircle_preflight_probe to anon;
grant select, insert, update, delete on table public.hercircle_preflight_probe to service_role;

create policy "Preflight public canary"
  on public.hercircle_preflight_probe
  for select
  to anon
  using (visible);

insert into public.hercircle_preflight_probe (id, label, visible)
values ('d88f36b2-e208-4fbb-96b2-4d1d3fad1365', 'hercircle preflight fixture v1', true);

commit;
```

The script probes Auth settings for the publishable key and requests a randomly generated nonexistent user ID with the server key to validate admin authorization. It creates no users. It inserts one UUID-scoped probe, reads and updates it, tests that the same protected row is hidden from the anonymous SDK client, then deletes only that probe and verifies its absence. A failed cleanup can leave a row labeled `probe` or `updated probe` in the fixture. Inspect the dedicated table if cleanup fails.

## Live smoke tests

```sh
python scripts/preflight.py --live
```

Run individual checks with `python scripts/test_supabase.py`, `python scripts/test_groq.py`, or `python scripts/test_voice_pipeline.py`. The combined run reuses a single catalogue request. A successful voice run leaves two fictional WAV files in `.preflight/`. On macOS, `afplay .preflight/autumn.wav` plays the sample.

Groq usage for one complete run is one model listing, three small chat calls, two TTS calls, and one short transcription. Retries are disabled. The script reports quota headers when supplied. Groq documents baseline free caps of 30 RPM, 1,000 RPD, 8,000 TPM and 200,000 TPD for GPT-OSS 120B, 20 RPM, 2,000 RPD, 7,200 ASH and 28,800 ASD for Whisper Turbo, and 10 RPM, 100 RPD, 1,200 TPM and 3,600 TPD for Orpheus English. Verify exact limits and plan in [Groq Console](https://console.groq.com/settings/limits). See [Groq rate limits](https://console.groq.com/docs/rate-limits).

- GPT-OSS 120B supports strict JSON Schema, a 131,072-token context and up to 65,536 completion tokens. The script caps each chat at 350 completion tokens. [Model limits](https://console.groq.com/docs/models) · [Structured outputs](https://console.groq.com/docs/structured-outputs)
- Whisper Turbo accepts FLAC, MP3, MP4, MPEG, MPGA, M4A, OGG, WAV and WebM. The free-tier upload limit is 25 MB, and each clip counts for at least 10 audio seconds. [Speech-to-text limits](https://console.groq.com/docs/speech-to-text)
- Orpheus English accepts up to 200 characters per request. The test requests WAV with the `autumn` voice. [Orpheus limits and voices](https://console.groq.com/docs/text-to-speech/orpheus)

For a Supabase 401 or 403, verify the URL and key belong to the same project and that the secret is an admin-capable backend key. For a missing canary or table, run the fixture SQL and rerun the Supabase script. For Groq 401 or 403, verify the key and the project's model permissions. For 429, check the account's quota and wait for the indicated reset. If model access fails, compare the account catalogue with documented free alternatives such as `openai/gpt-oss-20b` or `whisper-large-v3`. For English TTS, macOS `say` is a free local fixture source when available. It cannot validate Groq or the Autumn voice. The smoke tests always target the requested model IDs.

PASS indicates a completed successful check. FAIL indicates a check ran and found a mismatch or an error. SKIPPED identifies an optional check, a missing prerequisite, or an upstream failure. The script exits nonzero on FAIL. Treat any SKIPPED required check as preflight work still pending.

## Preflight results for December 6, 2026

| Status | Checks executed |
| --- | --- |
| PASS | Python 3.12.16, pip 26.3, virtual environment, all 12 package imports, and `pip check`. Node.js 24.23.0, npm 11.21.3, Git 2.50.1, and all six loopback bind probes. |
| PASS | Frontend dependency resolution, webpack production build, TypeScript, shadcn configuration, and Supabase JS, Recharts, Lucide and Zod imports. |
| PASS | All seven environment variables present. A temporary Git repository confirmed the ignore rules cover local secrets and permit `.env.example`. |
| PASS | Supabase project, Auth API, both keys and both SDK connections to PostgREST. |
| PASS | Groq's authenticated catalogue listed all three requested models. GPT-OSS 120B returned a valid response and extracted both fictional symptoms with strict schema validation. Whisper Turbo matched the macOS-generated test clip at 100% normalized token similarity. GPT-OSS 120B generated a symptom-specific follow-up. |
| FAIL | Turbopack could not bind a worker port. The webpack build completed. |
| FAIL | Both Supabase canary reads returned `PGRST205`. Run the fixture SQL above, then run `python scripts/test_supabase.py`. |
| PASS | After Orpheus terms acceptance, the live voice round trip generated an Autumn WAV, transcribed it at 100% normalized token similarity, generated a contextual follow-up, and synthesized the follow-up WAV. macOS `afinfo` recognized both files as 24 kHz mono PCM. |
| SKIPPED | Supabase protected-row CRUD and anonymous RLS because the fixture was missing. |
| SKIPPED | FFmpeg was absent and optional. Workspace Git tracking could not be inspected because the workspace had no Git repository. Groq's exact plan and organization limit settings require Console access. |

The live response headers showed 1,000 requests/day and 8,000 tokens/minute for GPT-OSS, 2,000 requests/day for Whisper, and 100 requests/day and 1,200 tokens/minute for Orpheus. The voice script reads the Groq SDK's parsed WAV bytes and fills in the streaming header lengths before validating the resulting files. The free local macOS speech fallback also passed as an independent Whisper fixture.
