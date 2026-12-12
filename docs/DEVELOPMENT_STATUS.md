# Development status

**Phases 0–3.1 are implemented. Phase 4 HerCircle Together has been revised for understanding and education. The new hosted migration and synthetic seed are pending.**

## Inspected baseline

- Existing Next.js scaffold, Tailwind/shadcn config, frontend package manifest and lockfile, Python requirements, setup notes and preflight script inventory were present. No application backend or Git repository was visible in this workspace.
- The existing preflight report documents Python/Node and frontend validation and a successful live Groq voice round trip after Orpheus terms acceptance and WAV parsing fixes.
- Phase 0 added only `AGENTS.md` and the seven Markdown documents under `docs/`. No application features, dependency changes, environment edits, migrations or external writes were performed.

## Supabase fixture verification

The live Supabase-only rerun of `.venv/bin/python scripts/test_supabase.py` passed after the owner applied the fixture SQL. The [sanitized run log](../.preflight/supabase.txt) records the results. Groq was not rerun.

| Check | Actual result |
| --- | --- |
| Connectivity and Auth | PASS. Project reachability, publishable key, server key, and both SDK paths responded as expected. |
| Public and server canary reads | PASS. Both returned exactly the expected public fixture fields: a fixed synthetic UUID, label `hercircle preflight fixture v1`, and `visible: true`. The full-row reads found no extra fields. |
| Server CRUD | PASS. Inserted and read a separate random-ID test row with `visible: false`, updated its synthetic label, deleted it, and verified it was absent afterward. |
| Anonymous RLS read | PASS. The publishable-key client without a user session could read the public canary and received an empty result when querying the exact protected row that the server client could read. |
| Unauthenticated restrictions | PASS. Requests without an API key were rejected. Public-key requests without a user session received Postgres permission denial `42501` for insert, update, and delete. |

The anonymous read comparison verifies RLS on the fixture. The server-key checks verify privileged CRUD, and the anonymous write denials verify fixture grants. The application schema is separate from this fixture.

## Approved architecture decisions

- The existing Supabase project is for development and synthetic demo data exclusively. Pre-created, pre-confirmed email/password accounts cover patient, family/partner, clinician and employer.
- FastAPI verifies auth and resolves database-backed roles. Ordinary database operations forward the user JWT and use RLS. The server secret is reserved for administrative workflows and seeding. Phase 1 uses no additional database credential or hosted infrastructure.
- Drafts remain separate from confirmed records. No raw audio retention is planned by default. Preserve the Markdown PromptManager with independently editable prompts and versioned YAML. Authorization and consent remain in the application and database.
- Family invitations will be in-app. Employer analytics will use independent synthetic aggregates only. Telephone calls and external notifications are out of scope. Browser speech and text input are the voice fallbacks.

## Phase 1 verification

| Status | Check |
| --- | --- |
| PASS | FastAPI startup on port 8000. Local HTTP returned 200 for health and 401 for unauthenticated `/api/v1/me`. |
| PASS · mocked upstreams | 14 pytest cases covering startup, readiness, environment validation, CORS, token claims, role denials, patient query scope, consent, seed idempotency, and prompt hot reload. |
| PASS · simulated identities | The additive migration applied to local PostgreSQL via PGlite. SQL checks covered fixture preservation, anonymous denial, two-patient isolation, role/workspace separation, consent, and refusal of role escalation and direct confirmed-record creation. This used PostgreSQL role switching and a simulated `auth.uid()`. |
| PASS | Frontend ESLint, Vitest (1 test), webpack production build and TypeScript. |
| PASS · mocked services | Playwright ran 5 tests in installed headless Chrome. All four role sessions passed sign-in, refresh, cross-role denial and logout. The invalid credentials, keyboard focus and 320 px layout checks passed. [Frontend run log](../.preflight/phase1-frontend.txt) |
| PASS · hosted | Applied Phase 1 SQL in the existing development project. FastAPI readiness returned HTTP 200. Seed and repeat seed both passed. All 23 live checks passed with real Supabase sessions, covering both patients' data isolation, role and workspace separation, anonymous denial and forged token rejection. [Live Supabase log](../.preflight/phase1-supabase.txt) |
| PASS · hosted browser | Headless Chrome passed sign-in, refresh, role routing, cross-role denial, sign-out and protected-route redirect for all four actual demo accounts. [Live browser log](../.preflight/phase1-live-browser.txt) |
| SKIPPED | Groq calls. Phase 1 prompt loading and application tests make no model requests. |

The [manual checklist](../README.md#manual-verification-checklist) remains the owner handoff. The workspace's seeded demo password is in the private, ignored `.env.phase1-demo` file.

## Later review items

Review pilot retention and deletion, clinical consent and roster provisioning, locale-specific urgent-response copy, and report contents before those features ship. Phase 2 will design draft staging and confirmation around user-scoped operations. Revisit credentials or infrastructure only if a concrete requirement cannot be met with that design.

## Risks and dependencies

| Risk or dependency | Phase response |
| --- | --- |
| Orpheus preview, provider terms, free-tier quotas and organization-wide sharing | Keep calls bounded, track live rate headers, exercise browser speech and seeded demo before presentation. Confirm production terms separately. |
| Browser recording differences, permission prompts and audio device variance | Test MIME types and capture on target browsers and devices. Keep type-to-continue and visible text available. |
| AI hallucination, prompt injection and transcription ambiguity | Separate untrusted inputs from instructions, verify evidence, preserve unknowns, use explicit confirmation and test with a labeled corpus. |
| Stale permissions, overlapping roles and cross-workspace access | Recheck current grants in app and database. Run direct PostgREST and race tests. |
| Sensitive data in logs, temporary audio files or PDFs | Use synthetic inputs only, redact telemetry, close temporary streams on every path, and scope PDF output and response caching. |
| New dev tooling and local infrastructure | Vitest and Playwright are available locally. The existing Supabase project now has the Phase 1 schema and seeded test accounts. |
| Real data handling | Defer real patient data, regulatory and vendor review, production access controls and incident procedures to a separate approved pilot decision. |

The next milestone is the owner's physical-device verification of Phase 2.

## Phase 2 milestones and verification

| Milestone | Implementation and actual result |
| --- | --- |
| 2A · Audio | `backend/audio.py`, `backend/voice.py`, and the patient check-in support bounded microphone upload and browser playback, with stop, replay, mute and device voice. PASS for separate live Orpheus WAV and Whisper calls. PASS for headless playback and fixture-audio transcription. The physical microphone was not exercised. |
| 2B · Conversation | `backend/conversations.py`, `backend/voice_ai.py`, and editable companion prompts maintain bounded context, fetch confirmed check-ins only with separate consent, and route explicit urgent or restricted input to fixed copy. PASS for live intro, spoken audio, multiple turns and hosted context persistence. |
| 2C · Extraction | `backend/voice_schemas.py`, `backend/prompts/symptom_extraction.md`, and `backend/evaluations/phase2.json` implement a separate strict and evidence-checked extraction call. PASS for the fictional dataset and live schema, negation and unknown-severity checks. An initial mixed-clause check failed and passed after the evidence handling and prompt were updated. |
| 2D · Confirmation | `supabase/migrations/202612060002_voice_checkins.sql` and the review UI separate drafts and confirmed rows. PASS on local PostgreSQL and hosted Supabase for edited confirmation, duplicate retry and isolation with two actual patient JWTs. A hosted consent response initially failed because the repository returned extra database columns. After projecting the API contract, the complete hosted patient flow passed. |
| 2E · Playground | `backend/playground.py`, PromptManager, and the local playground verified key enforcement, production disablement at the API, and a live temporary override. The integrated browser run passed the patient flow and timed out on the playground selector. An isolated playground rerun passed after the select received an explicit accessible name. |

- PASS: 22 backend tests, including Phase 1 regression and a mock-provider FastAPI pipeline. Both local PostgreSQL migration and policy suites passed.
- PASS: frontend lint, Vitest, webpack build, typecheck and six Playwright tests. The main browser test suite uses mocked services and capture. [Frontend log](../.preflight/phase2-frontend.txt)
- PASS: live Groq audio and GPT-OSS checks, hosted Chrome patient acceptance through confirmed Supabase persistence and second-patient denial, and isolated developer playground acceptance. [Groq log](../.preflight/phase2-groq.txt) · [Hosted patient log](../.preflight/phase2-hosted.txt) · [Playground log](../.preflight/phase2-playground.txt)
- SKIPPED: physical microphone capture, audible listening and browser-provided speech quality. The hosted browser test fed an existing fictional WAV through the real upload, provider and playback flow. The manual instructions are in [README](../README.md#phase-2-voice-companion).

The ordinary app uses the patient's JWT for Supabase, with no service-role key in the check-in path. The confirmation function derives the actor from Supabase Auth and commits confirmation, the current symptom projection and draft clearing together. Expired drafts become inaccessible immediately and are purged when that patient next starts a check-in. Fixed urgent guidance and reviewed-release criteria remain synthetic-prototype functionality. No clinical review or emergency monitoring is claimed.

## Phase 3 verification

- **Working**. The patient homepage shows Mind & Mood, Cycle & Hormones, Sleep & Energy, Physical Health, Treatments & Laboratory Results, and Support & Quality of Life. It retains the existing voice check-in and adds weekly insights and doctor-visit preparation. The module pages include histories, trends, owner-only manual editing and removal, and synthetic file import. Historical cycle intervals use reported starts. Laboratory units and ranges remain as reported.
- **PASS · local**. 31 Python tests, 3 Vitest tests, frontend lint, typecheck and production build. All 9 Playwright cases passed against mocked services, including the six-module navigation, entry editing/import, and the existing hands-free flow. All three PostgreSQL suites passed with simulated identities. [Frontend log](../.preflight/phase3-frontend.txt)
- **PASS · hosted with synthetic data**. Owner-only writes and edits, cross-patient/family denial, CSV deduplication, lab units and source provenance, projection of previously confirmed voice records, verified numerical trends with cited observations, and exclusion of private entries from visit notes. One live Groq request returned acceptable wording from a verified comparison. Temporary test records were removed. [Hosted log](../.preflight/phase3-hosted.txt)
- **PASS · hosted browser**. The seeded patient signed in on mobile-width Chrome, saw six modules and the existing voice orb, and opened the period calendar without horizontal overflow.
- **Assumptions**. Insight periods use UTC calendar dates and compare logged days. Dated numerical patterns exclude unknown and private observations. Confirmed voice records retain their Phase 2 provenance and display read-only. Clear, fully dated voice period boundaries can appear on the calendar; ambiguous dates remain unknown. Treatment overlay uses explicitly recorded date spans and supplies no medication guidance.
- **Deferred**. The provider boundary and assessment storage design are documented. Official MRS/MENQOL content and scoring require licensing and clinical administration review. Native health and wearable connectors, support sharing and feedback workflows, and clinician report delivery remain outside Phase 3. No new physical microphone or phone check was performed for this dashboard update.

## Phase 3.1 stabilization

- **Fixed**. The homepage and detail modules now use the patient profile’s local day. A voiced period entry with an explicit occurrence date outside the selected window no longer appears in filtered history solely because it was confirmed recently. The saved-check-in receipt still follows confirmation time. Calendar spotting indicates the logged observation day instead of repeating on every day of a period span.
- **Fixed**. The Next.js proxy now checks the browser origin against the incoming HTTP host. Next’s normalized internal hostname caused legitimate check-in writes on a loopback address to return 403. Cross-origin writes still return 403.
- **Fixed**. Changing the history window clears stale rows and stale load errors. A saved mutation now reports a distinct message if only the history reload fails. The mood picker reflects the latest saved value after reload. The weekly chart continues to show daily averages, distinguished from the latest daily mood.
- **PASS · local**. 39 Python tests, 4 Vitest tests, lint and a production build including TypeScript checks. All three local PostgreSQL policy suites passed, including owner-only CRUD, draft isolation and confirmation, legacy confirmed record preservation, provenance and write-version checks.
- **PASS · mocked Chrome**. 11 Playwright tests, including voice confirmation and dashboard refresh, mood persistence, chart table values, history filter failure and recovery, manual edit/delete after reload, loading and empty states, and overflow at 390 px.
- **PASS · hosted Supabase**. Existing confirmed voice records projected into the dashboard. Actual patient and family sessions verified isolation and role denials, and anonymous access was rejected. Hosted create, update, deletion, unit handling, duplicate import, verified insight sources and private visit-note exclusion passed. Synthetic test rows were removed.
- **Remaining**. Routine voice observations without a supported explicit occurrence date are visible in recent check-ins and module history and are excluded from date-based charts. Physical-device capture and audible quality still need manual verification. No registration flow or new role dashboards have shipped.

### Live Groq timing and candidate model

Each value is wall-clock milliseconds. The three fictional fixtures are from the existing Phase 2 evaluation set. STT includes sending the WAV to Groq. The app uses buffered replies. First structured content was measured with a separate streaming probe and ends at the first returned structured content. The elapsed time can include provider reasoning before that content.

| Fixture | Whisper | 120B buffered | 20B buffered | 120B first content | 20B first content | Orpheus WAV |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Current symptom | 626 | 577 | 494 | 1,349 | 229 | 1,005 |
| Negated symptom | 371 | 507 | 213 | 307 | 228 | 836 |
| Historical symptom | 315 | 760 | 354 | 447 | 355 | 906 |

Both GPT-OSS models passed the six live extraction cases and all three ordinary structured reply checks. Four safety cases passed the same local routing rules without provider calls. Median buffered reply latency was 577 ms for 120B and 354 ms for 20B in this small sample. Keep the 120B default pending review of a larger quality/latency sample. Autumn remains the default and browser speech is selectable. Raw test audio is temporary. The benchmark output contains fixture IDs, timings and status only. [Provider log](../.preflight/phase31-voice.txt)

### Live Chrome playback benchmark

All three runs passed with the real Next.js proxy, FastAPI, Supabase and Groq STT/LLM. Chrome used a deterministic speech envelope for the existing detector and a temporary fictional WAV as microphone input. Playback was measured from the browser event. Values are milliseconds, and detector time starts at the last detected voiced sample.

| Fictional turn | Voice | Detection | Client upload | Whisper adapter | LLM provider | Orpheus adapter | Reply audio start | End of speech to playback |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Current symptom | Autumn | 910 | 104 | 416 | 660 | 1,309 | 2,215 | 7,109 |
| Negated symptom | Device | 909 | 105 | 359 | 503 | — | 3 | 3,193 |
| Historical symptom | Device | 910 | 101 | 362 | 440 | — | 3 | 3,090 |

Reply audio start measures the time from initiating playback work to Chrome's playback event. For Autumn this includes the TTS request and its adapter duration. Client upload and provider durations are nested inside their respective request totals and should not be added to those totals. Device mode avoids Orpheus requests. These were different fixtures, with one Autumn and two device samples, so they do not establish a controlled end-to-end speedup. Device voice quality and physical microphone timing remain unverified. The benchmark discarded all three drafts. [Browser timing log](../.preflight/phase31-browser-verified.txt)

Architecture and acceptance gates for direct signup, support, clinical sharing and synthetic employer benefits are in [development plan](DEVELOPMENT_PLAN.md). Patient identity, workspace membership, care authorization and sponsor entitlement have separate boundaries. No migrations or portal implementations were added during stabilization.

## Phase 4 · HerCircle Together understanding companion

- Reused the existing role-gated patient and supporter portals, invitations, relationships, Groq integration and PromptManager. The supporter experience now centers on authorized wellbeing, optional ideas and education. Prior task tables and endpoints remain available for compatibility with the earlier demo. The current screens do not create or display assignments.
- Per-person consent requires an enabled category and a specifically approved source version. A fixed database projection excludes private observations, raw transcripts, notes, numeric scores, lab details and medication details. The patient sees a proposed preview before saving. Sexual wellbeing also needs an explicit manual eligibility choice. Records marked private remain ineligible.
- Share reads authorize anew before summaries or ranked suggestions are returned. The bounded process cache is keyed to the actual permitted projection and consent version. Changing the source version or sharing choices makes earlier cached results unreachable. A relationship revocation denies later reads. The UI shows dated windows and keeps undated observations out of current wellbeing.
- Use the hands-free voice orb on the Together page or type in the expandable conversation panel. It has no patient context and stores a maximum of 12 exchanges under the supporter identity. History deletion resets the revision so a concurrent model reply cannot restore it. The library provides 12 short sourced cards, with related reading by theme and topic. Clinical review is still pending.
- Verification passed locally. 45 backend tests, 4 Vitest tests, 13 mocked Chrome tests, frontend lint and production build, and all five PostgreSQL policy suites passed. Chrome covered desktop patient preview, 320 px supporter view, topic-based preview, hands-free voice with spoken finish, education navigation, private chat deletion, revocation and the existing patient voice flow. Two live Groq smoke cases passed after increasing the chat-specific completion budget to accommodate structured output. The chat smoke used mocked persistence and only fictional text.
- Manual test using separate Maya and Alex sessions. Invite or select Alex, preview only a subset of eligible sleep or symptom observations, then save. Verify Alex sees that subset and can browse an article, chat and delete history. Return as Maya and remove a single observation or revoke the relationship. Refresh as Alex and verify the updated access. Use synthetic records only.
- Hosted rollout of migration 005 and the new synthetic seed is pending. The earlier migration 004 is already in the development project. Apply 005 and restart both app processes before running the new seed. No clinician or employer features changed.

[Journey migration](../supabase/migrations/202612060005_supporter_journey.sql) · [Demo setup](../README.md#hercircle-together-demo)

The topic picker preselects current-week eligible observations for preview. Saving still records exact approved versions. Previously approved snapshots stay selected, with individual edits available under Fine-tune entries.

## Cartesia Sonic 3.6 patient speech

- Cartesia is the configured primary patient check-in voice. The official Python SDK streams English mono PCM at 24 kHz through the existing authenticated speech route. The browser schedules audio from an initial ~80 ms block, then continues in order. The microphone waits for playback to end. The stop control aborts the request and stops queued audio. Browser/device voice and the WAV compatibility path remain available.
- Orpheus automatically handles a Cartesia timeout, missing credentials, empty response or provider error before Cartesia audio is sent. After a stream has started, the app stops the interrupted playback and keeps the reply visible. Automatic restart of the entire reply would repeat audio. Resuming the remaining words after a midstream fault is not implemented.
- GPT-OSS replies remain buffered for structured validation, safety disposition, check-in step selection and persistence before synthesis. The prompts encourage one or two warm, concise sentences and one relevant question. Groq STT, extraction, Supabase persistence and the supporter’s device voice are unaffected.
- Preflight with SDK 5.3.0 authenticated the configured voice and synthesized one fictional sentence with `sonic-3.6`. First PCM arrived in 165 ms and the stream completed in 296 ms. The resulting WAV passed macOS playback via `afplay`. Provider timings are wall-clock samples, not guarantees.
- Verified 45 backend tests (including streamed response and pre-audio Orpheus fallback), 5 Vitest tests (including playback before EOF and abort), 13 mocked Chrome tests, lint and production build. No database migration was required.
- The hosted Chrome check-in passed with fictional microphone input and real Cartesia playback, Whisper, GPT-OSS, extraction, confirmation, an idempotent confirmation retry, and second-patient denial under Supabase RLS. For the 54-character opening turn Cartesia returned audio in 414 ms and finished in 646 ms. Browser playback was scheduled at approximately 1,096 ms from the start of the speech operation. The two measured GPT-OSS reply calls took 678 ms and 403 ms. A repeat confirmed both the opening and a spoken conversational follow-up. The 107-character follow-up returned first audio in 181 ms, finished synthesis in 618 ms and was scheduled for browser playback at approximately 807 ms. Its GPT-OSS call took 410 ms. Physical microphone capture was not measured.
- Logs contain the Cartesia input character count, first audio and total synthesis timings. The voice timing events include the buffered LLM call and the estimated browser start of scheduled PCM playback. They contain no transcript text or audio.

[Cartesia API overview](https://docs.cartesia.ai/) · [Streaming bytes endpoint](https://docs.cartesia.ai/api-reference/tts/bytes) · [Official Python SDK](https://github.com/cartesia-ai/cartesia-python)

## Grounded check-in follow-ups

- Substantive turns now supply recent questions, answers and conversation steps to GPT-OSS. The route uses the validated response instead of discarding its wording for every turn. A rating question requires a short quote from the current report. An explicit rating or negation in that clause blocks a repeated question. A new observation can keep the check-in open after an invitation to add anything else.
- Exact short rating answers and clear finish replies use local transitions after the existing safety check. A rating binds only to the symptom the last question named when that target can also be grounded in the extraction. The route reuses the initial processing-consent read for context selection and rechecks consent after the provider call. Voice, extraction and confirmation remain in place.
- Raised the patient speech allowance from three to six requests per minute to match the current transcription and turn allowances. The former cap could interrupt short conversations independently of network latency.
- All 45 backend tests passed. Three live fictional GPT-OSS cases took 862 ms for an already-rated symptom, 606 ms for a new symptom mentioned after a follow-up, and 333 ms for a frequency report. This measures the model call only. A fresh microphone-to-playback benchmark was not run.

The check-in now asks for missing frequency on episodic reports such as headache and hot flashes. Counts attach to the named symptom, and short count answers use the faster listening pause. The review keeps clear appetite reports even if the extraction model omits them. Unqualified affirmative symptom reports are current in the daily check-in without inventing an occurrence date. Historical and uncertain language still influences timing. Recent catch-all prompts are avoided, available voice turns have higher per-minute limits, and review uses its own rate-limit bucket. All 45 backend tests and the frontend production build passed. A hosted fictional draft recorded headache, hot flashes and appetite change as current, retained frequency and was discarded.

## HerCircle Together voice and controls

Alex’s voice conversation now streams Cartesia Sonic 3.6 through the same PCM player as the patient check-in. The endpoint speaks only the latest reply associated with the authenticated supporter and current chat revision. Orpheus is the pre-stream fallback. Together offers separate Talk and Type controls, visible voice status, a prominent End conversation action and expandable conversation history.

46 backend tests and 13 mocked Chrome tests passed, along with lint and the production build. The hosted provider returned PCM for a fictional supporter reply with mocked persistence in 479 ms to first audio. No database migration was required.

## Phase 5 · HerCircle Clinical

- Implemented the clinician practice dashboard, searchable roster, engagement indicators, last shared check-in, recent observations, upcoming recorded appointment dates and available briefings. Existing clinicians without an affiliation can create an independent practice. A clinician can invite an existing patient account through the app.
- Implemented the 7, 30 and 90 day patient view with section tabs, date and provenance labels, cycle history, symptom trends, treatment timeline and labs with recorded units. Reused patient analytics for comparisons. The new clinical view reads only currently authorized records. Voice observations without exact dates carry a confirmation timestamp.
- Added My Healthcare Provider for patient acceptance, separate sharing scopes, a 30-day preview, optional recorded appointment date and revocation. The clinician portal’s AI briefing requires separate AI and report permission. GPT-OSS prioritizes verified source items and discussion topics. Reports and cached briefings reauthorize the caller. PDFs are generated in memory. The synthetic report was rendered and visually inspected.
- Core changes are migration 006, backend clinical service and PDF renderer, clinical prompt and API routes, clinician and healthcare provider views, and the synthetic seed and tests. No patient voice, Cartesia or supporter flow was redesigned.
- Verification passed for 50 backend tests, 5 Vitest tests, 14 mocked Chrome tests, all six local PGlite PostgreSQL suites, frontend lint and the production build. Database tests used simulated Supabase identities to verify invitation acceptance, record and role isolation, date filtering, newly confirmed voice data and revocation. The Chrome suite exercised the clinical flow and patient and supporter regressions. One live Groq smoke test used a fictional authorized fixture and mocked persistence. After restart, the frontend login returned 200, the backend reported readiness and a signed-out clinical request returned 401.
- Limits. Invitations require existing accounts. Names and dates shown are from authorized records. No appointment scheduling, chart write-back, production onboarding or emergency monitoring was added. The initial dashboard enriches up to 20 authorized roster entries.
- Hosted demo verified after migration 006. The seed initially accepted Maya's invitation but could not save sharing because the API capped the list at nine of ten valid choices. The patient preview route also conflicted with the generic connection action route. Both are fixed, and a regression test exercises preview and save with all ten choices. The backend suite now passes 51 tests.
- Completed the interrupted synthetic seed. The patient preview showed 100 observations in 30 days. Dr. Rivera's authorized views returned 50, 100 and 103 observations over 7, 30 and 90 days. A live Chrome smoke test signed in at localhost, opened Maya from the roster, changed the date window and downloaded a valid PDF. Hosted revocation was not tested on the active demo connection. Rehearse revocation on a disposable relationship.
- The clinician overview now shows dated sleep, mood and symptom charts, roster activity bars and a compact briefing with expandable source observations. The old briefing could return successfully with little visible change. The new panel reports progress, errors and completion. Groq receives up to three recent authorized records per category so dense daily tracking leaves room for less frequent records.
- Seeded Priya Shah and Evelyn Brooks alongside Maya in the development project using `scripts/seed_clinical_roster.py`. The fictional cases have 44 and 42 records respectively, plus recorded upcoming visits. A seed rerun preserved existing sharing choices. The follow-up passed 52 backend tests, 5 Vitest tests, 14 mocked Chrome tests, lint and the production build. A live browser test generated a Groq briefing with four discussion topics for Priya and verified the completion state.

[Migration 006](../supabase/migrations/202612060006_clinical.sql) · [Demo setup](../README.md#hercircle-clinical-demo)

## Phase 6 · HerCircle at Work

- Built the employer sidebar, metric cards, enrollment and adoption chart, monthly engagement, and survey charts for workplace challenges, accommodations and resource preferences. The dashboard adds example actions, a workplace education hub, illustrative sponsored access and contract information, and a downloadable quarterly wellness PDF.
- Migration 007 creates an organization-only synthetic dataset and a scoped database projection. The API requires an employer role and the database checks active workspace membership. Reportable figures use fixed quarters and suppress results when either count in a breakdown is below the configurable floor. Employer sponsor settings have no connection to patient access or clinical permissions.
- Verification passed for 55 backend tests, 5 Vitest tests, 15 mocked Chrome tests, all seven local PostgreSQL policy suites, frontend lint and the production build. Signed into the hosted development project using the existing employer account and verified Q3 charts, Q1 survey suppression, a downloaded PDF, and denial of patient, clinical and supporter APIs. The final dashboard was checked at 390 and 1440 pixels. A hosted Data API check denied raw employer fixture reads and returned no individual records. Tested two-organization isolation and revoked membership in local PostgreSQL. Rendered and reviewed both the ordinary and suppressed one-page reports.
- Demo. Open [the employer portal](http://localhost:3000/employer) as `hercircle-demo-employer@example.com`. Start on Q3 2026 for the full charts, then switch to Q1 2026 for the suppression example. The development project dashboard was confirmed live. Enrollment codes, sponsorship and billing are illustrative. No paid services were added.

[Migration 007](../supabase/migrations/202612060007_employer.sql) · [Demo instructions](../README.md#hercircle-at-work-demo)
