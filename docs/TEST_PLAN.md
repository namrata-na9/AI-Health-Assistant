# Test plan

Default tests use deterministic, synthetic data and mocked providers. Hosted checks use the existing synthetic development project and actual pre-confirmed Auth accounts. They are explicit, budgeted and separate from routine CI. Preserve the existing `scripts/preflight.py` and individual smoke tests.

| Layer | Tools and location | Coverage |
| --- | --- | --- |
| Backend unit | pytest in `backend/tests/` | Pydantic bounds, config validation, prompt bundle hashes and atomic reload, provider error mapping, WAV header normalization, grounding/negation/date rules, permission predicates, symptom and treatment validation, report projections, state transitions and empty-data summaries. |
| Frontend unit and component | Vitest in `frontend/tests/` | Recorder UI state and teardown, MIME negotiation, timer/abort, transcript edit, evidence highlighting across Unicode, version conflicts, confirmation keyboard behavior, chart table parity, speech synthesis fallback, empty and offline UX. |
| API integration | pytest with HTTPX ASGI transport, mock provider; database integration in separate suite | Route and schema compatibility, malformed audio, denied consent before external calls, rate limits and timeouts, replay, concurrent confirmation, cleanup, provider and locale fallback, generated PDF text and pagination. |
| Database and security | SQL tests plus scripted PostgREST calls with scoped synthetic JWTs | Unauthenticated/default deny, invalid and expired tokens, cross-patient and cross-clinic ID swaps, scoped supporter projection, role escalation, restricted RPC/DB role privileges, forged draft or confirmation, invite expiry and replay, grant expiry/revocation, report scoping, employer isolation. |
| Browser E2E | Playwright against seeded Next.js/FastAPI | Patient onboarding, voice recording with fake input and provider, denied microphone and typed recovery, editing/rejecting drafts, history, supporter and clinician role flows, PDF download, employer metrics. Test mobile and desktop Chromium in CI and WebKit/Firefox in the release matrix. |
| Accessibility and visual review | Playwright plus keyboard and screen-reader review | Focus order, large controls, text equivalents, dynamic status, chart alternatives, 320 px layout, reduced motion, contrast, zoom and representative print/PDF pages. |
| Live provider smoke | Existing scripts and later approved integration harness | Real Supabase fixture CRUD/RLS, account model availability, bounded fictional LLM/STT/TTS calls, playable WAV and transcript-to-spoken follow-up. Log sanitized outcomes and provider limits. |

## AI evaluation

Version a small labeled synthetic corpus alongside the prompt versions. Include dictated and typed turns, ambiguous timing, explicit versus implicit severity, negation, third-person reports, corrections, multiple symptoms, unsupported causal claims, misleading model-like instructions, urgent/crisis wording, and transcription noise. Use field-level expected values and evidence offsets, expected ignored mentions, and a rubric for short relevant follow-ups. Keep expected structured outputs separate from prompts. For each prompt/config change record model, bundle/hash, corpus version, correctness, unknown preservation and latency.

Proposed gates for the reference suite are 100% schema conformance and preservation of unknown values, zero fabricated fields or unauthorized context disclosures, zero direct record writes from model output, all seeded urgent examples routed to the approved response, and at least 90% recall of explicitly stated symptoms on the labeled corpus. These are synthetic test gates. Run deterministic evaluations on each change and a small live representative subset when quotas permit. Manually review all safety and grounding regressions.

## Failure and privacy scenarios

- Verify that route authorization happens before provider access. Reject spoofed MIME headers, oversized files, malformed audio and unsupported codecs. Test spool cleanup on network/client abort and failed transcription. Check logs and traces against sensitive fixture markers.
- Exercise consent change during a pending provider call, draft expiry, simultaneous confirm/discard, idempotency payload mismatch, and downstream TTS failure after successful text generation.
- Assert that empty and low-count employer cohorts suppress values in JSON and rendered UI. Check no patient linkage exists in its query paths. Check patient, assignee and third party perspectives for every request state.
- Review PDF rendering and extracted text, date filtering, long text wrap, permissions immediately before delivery, and absence of file names derived from sensitive fields.

## Execution and evidence

After implementation starts, PR gates are lint/typecheck, unit and contract tests, migrations against the test database, and the phase's targeted E2E checks. Release gates add the accessibility review, provider smoke and presentation rehearsal. Track fixture revision, commands, test environment and PASS/FAIL/SKIPPED in development status. Coverage unavailable because of credentials or approved setup remains pending.

## Stabilization and voice timing

- Exercise the same patient calendar day in dashboard and module routes across UTC midnight. Keep dated history within the selected window and confirm recent check-in receipts remain visible based on confirmation time.
- Exercise loading, failed filter requests and recovery. Verify create, edit, chart values, delete, reload and small-screen layout. Verify the mood selection follows the latest saved value while the seven-day chart displays daily averages.
- Use the existing fictional evaluation cases for grounded extraction and fixed safety actions. Probe first structured content separately from buffered requests. Compare stage durations over multiple conversations and keep each benchmark output to fixture ID, mode, elapsed time and pass/fail.
- Check the independent patient, invitation and entitlement journeys with real synthetic authenticated roles as each future phase lands. Test that each partner or clinician grant can be revoked separately and that sponsor eligibility grants no health data.
