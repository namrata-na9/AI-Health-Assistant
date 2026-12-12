# API contracts

FastAPI publishes OpenAPI under the app API. Routes below use prefix `/api/v1`. Supabase handles login, access token refresh and logout. All routes except health and readiness require a Supabase bearer access token. The browser uses a single typed fetch client and validates critical responses with Zod. Pydantic rejects unknown request fields and validates length, dates, bounds and enums. IDs are UUIDs. Nullable fields explicitly use JSON null. Stable errors are safe for the UI to render.

## Phase 1 implemented surface

Phase 1 includes GET `/health`, GET `/ready`, GET `/me`, GET `/portals/{role}`, PUT `/me/profile`, PUT `/me/consents/{purpose}`, and GET `/me/symptoms`. The read-only symptom route returns up to 25 owned confirmed rows. `/me` includes the account's database-backed `roles` array. Readiness returns 503 until Supabase Auth and the app schema respond as expected. The remaining contracts describe future phases.

## Conventions

- Mutable aggregates use integer versions. Use `If-Match` for edits and confirmation or an explicit `version` on body-based state actions. An expired draft is 410 and a conflicting version is 409. Return 404 for out-of-scope object IDs to prevent discovery, 403 for missing current consent or workspace privilege where existence is already known, and 401 for invalid auth.
- Idempotent create/confirm routes accept `Idempotency-Key` with a UUID. For chargeable turn/STT/TTS work, a running duplicate reports a retryable conflict and an identical completed turn reuses its owned result. Audio and STT output are never stored for idempotent replay. A short-lived per-actor throttle controls duplicate in-flight requests. Idempotency state binds actor, operation and payload fingerprint. Failed processing releases or expires its claim without creating confirmed records.
- Lists return `{items: T[], next_cursor: string|null}`. Default 25, max 100. Cursor binds list type and filters and uses a stable sort key with an ID tiebreaker. Record date filters use inclusive `from`, exclusive `to`; default history window 90 days and maximum export window 1 year.
- Error shape is `{error:{code:string,message:string,request_id:string,retryable:bool,field_errors?:[{path:string,code:string}],retry_after_seconds?:int}}`. HTTP 413 for size, 415 for unsupported format, 422 for schema/business validation, 429 for rate limits, 502 for invalid upstream responses, 503 for unavailable services and 504 for provider deadlines. Suppress vendor internals and conversation content in errors. Return `Retry-After` if known.
- Proposed app-level demo caps per user are six STT and six turns per minute, three TTS per minute, and two PDFs per minute. Within the single demo FastAPI instance use a bounded local limiter and provider concurrency caps. Introduce shared enforcement before horizontal scaling. Quotas are configured below the provider limits for a single demo cohort and monitored at organization level. Do not synthesize automatically on a quota failure.

## Profile and consent

| Method and path | Request | Success |
| --- | --- | --- |
| GET `/health` | None | 200 `{status:"ok"}` with no dependency detail or secrets |
| GET `/me` | None | 200 `{profile:Profile|null, workspaces:[{id,kind,role}], consents:Consent[]}` |
| PUT `/me/profile` | `{preferred_name,timezone,life_stage:null|string}` | 200 `Profile` |
| PUT `/me/consents/{purpose}` | `{granted:bool,policy_version:string}` | 200 `Consent` |
| GET / POST `/me/shares` | List, or `{recipient_id,clinic_id:null|uuid,scopes:Scope[],expires_at:null|datetime}` | 200 list or 201 `{grants:Grant[]}` |
| DELETE `/me/shares/{grant_id}` | None | 204 including repeat revocation by owner |

`Profile` contains ID and the submitted fields. `Consent` contains purpose, granted, version and changed time. Purpose is `voice_processing`, `conversational_ai`, or `confirmed_history_context`. `Grant` adds ID, exact scope and revocation time. A valid grant requires a matched active relationship. Scopes are the exact identifiers in [database design](DATABASE_DESIGN.md).

## Voice and confirmation

| Method and path | Request | Success |
| --- | --- | --- |
| POST `/voice/transcriptions` | Multipart `audio`, MIME and duration validated server-side | 200 `{text:string,source:"groq"|"fixture"}` |
| POST `/conversations` | Empty object | 201 `{id,expires_at}` |
| GET `/conversations/{id}` | Optional cursor for turns | 200 `{id, turn_page:Page<Turn>, expires_at}` |
| POST `/conversations/{id}/turns` | `{text:string,source:"typed"|"reviewed_transcript"}`, max 2,000 characters | 201 `{turn:Turn,draft:Draft|null, warnings:string[]}` |
| POST `/conversations/{id}/turns/{turn_id}/speech` | Empty object. Read owned reply server-side and check current voice consent. | 200 PCM `audio/wav`, `Cache-Control: no-store`. Client can read reply aloud locally on failure with user action. |
| GET `/drafts/{id}` | None | 200 `Draft` |
| POST `/drafts/{id}/confirm` | `{version:int,selected:[{candidate_id,fields:SymptomFields}]}`, at least one | 200 `{draft_id,status:"confirmed",records:SymptomRecord[]}` |
| POST `/drafts/{id}/discard` | `{version:int}` | 200 `{draft_id,status:"discarded"}` |

- `Turn` includes ID, user text, reply text, timestamp and reply kind `follow_up|safety|demo`. Provider failure can return a validated text reply with `draft:null` only when a safe reply is actually available. TTS failures leave the turn and draft usable.
- `SymptomFields` has `symptom_code:string`, `occurred_on:date|null`, `date_precision:"day"|"month"|"unknown"`, `severity:int|null` (0–10), `frequency_text:string|null`, `duration_text:string|null`, and `notes:string|null`. For month precision use the first day as a sortable anchor, render month only and avoid day-level aggregation. Explicit patient-edited values need no model evidence.
- `Draft` contains ID, version, state, expiry and `candidates:[{id,fields:SymptomFields,evidence:[{field,start,end}]}]`. Evidence offsets are zero-based Unicode code points into owned submitted turn, end exclusive. Convert to browser string indices before highlighting.
- `SymptomRecord` adds ID, version, confirmation timestamp and provenance `manual|conversation`. Unknown fields stay null. The confirmation response carries values as committed by the database.

## History, support and organizations

| Method and path | Request | Success |
| --- | --- | --- |
| GET / POST `/me/symptoms` | Filter date/code, or explicit manual `SymptomFields` | 200 page or 201 `SymptomRecord` |
| PATCH / DELETE `/me/symptoms/{id}` | Changed fields and version via `If-Match` for correction/withdrawal | 200 current record or 204 withdrawal |
| GET / POST `/me/treatments` | Filter dates, or `TreatmentFields` | 200 page or 201 `TreatmentEntry` |
| PATCH / DELETE `/me/treatments/{id}` | Changed fields, version via `If-Match` | 200 current entry or 204 withdrawal |
| GET `/me/insights` | Date window | 200 `{series:[{period,count,known_severity_count,mean_severity:null|number}], notes:string[]}` |
| GET `/circle/members` | Cursor | 200 page of `{id,display_name,status,granted_scopes}` |
| POST `/circle/invites` | `{recipient_id,scopes:Scope[]}` | 201 `{id,expires_at}` for the in-app invitation |
| POST `/circle/invites/accept` | `{invitation_id}` | 200 `{membership_id,status:"active"}` |
| DELETE `/circle/members/{id}` | None | 204, revoke membership and associated scopes |
| PUT `/me/support-preferences`, GET `/circle/patients/{id}/preferences` | PUT `{categories:string[],note:string|null}` | 200 same safe projection |
| GET `/support/ideas` | None | 200 `{items:[{id,label,suggested_text}]}` from catalog |
| GET / POST `/support/requests` | Assigned or owned list, or `{member_id,title,description,due_on:date|null}` | 200 page or 201 `SupportRequest` |
| POST `/support/requests/{id}/actions` | `{action:"complete"|"decline"|"cancel"|"acknowledge",version:int}` | 200 `SupportRequest` |
| PUT `/support/requests/{id}/feedback` | `{helpful:bool,note:string|null}`, owner after completion | 200 `{request_id,helpful,note}` owner only |
| GET `/clinics/{clinic_id}/patients` | Cursor | 200 page of scoped `{id,preferred_name,available_sections}` |
| GET `/clinics/{clinic_id}/patients/{id}/history` | Date window and cursor | 200 typed history page with permitted symptom/treatment items |
| POST `/me/reports`, POST `/clinics/{clinic_id}/patients/{id}/reports` | `{from:date,to:date,sections:["symptoms"|"treatments"]}` | 200 `application/pdf`, attachment and no-store |
| GET `/employers/{id}/overview` | None | 200 `{synthetic:true,period,metrics:[{label,value:number|null,suppressed:bool,unit}]}` |

`TreatmentFields` holds name, nullable start/end dates, usage and perceived effect. Entries add ID and version. `SupportRequest` includes submitted fields, ID, version, timestamps and status from `open|completed|declined|cancelled|acknowledged`. Creating a support assignment requires the recipient's current request scope. Clinician list, history and export each recheck same-clinic membership and consent. Endpoint-level tests cover requests made with stale browser-side role state.

## Phase 3 patient dashboard

All routes require patient authorization and use the patient's scoped Supabase access. They use the existing API error convention. The dashboard reads confirmed voice observations without modifying Phase 2 endpoints.

| Method and path | Request | Response |
| --- | --- | --- |
| GET `/dashboard` | None | 90-day overview with module counts, verified patterns, up to 12 non-private visit entries, window and truncation flag. Pattern evidence includes observation ID, label, date and source. |
| GET `/dashboard/modules/{module}` | Optional `days`, 7–730, default 365 | A module's sourced entries, observed cycle intervals, applicable symptom overlay, and truncation flag. |
| POST `/dashboard/entries` | `{id?:uuid,kind,observed_on,label,details,private?}` | 201 canonical entry. A client-supplied ID is safe to retry when data is unchanged. |
| PUT `/dashboard/entries/{id}` | `{observed_on,label,details,private,version}` | 200 edited record with increased version. Stale writes return 409. |
| DELETE `/dashboard/entries/{id}` | Required `version` query | 204 removed record. A stale version returns 409. |
| POST `/dashboard/import` | `{format:"csv"|"xml",content:string}` | `{inserted,duplicates,conflicts}` after row validation. At most 100 records and 100 KB. |
| POST `/dashboard/explain` | `{pattern_id}` | `{text:string,source:"groq"|"verified"}`. Requires AI processing consent and a currently verified pattern. The provider receives only a verified qualitative comparison. Rejected wording falls back to that comparison. |

Manual and imported dates are calendar dates. Window boundaries use UTC. Confirmed voice observations are included by confirmation date with a nullable occurrence date and no editable version. Numerical comparisons omit records without verified dates or values. Pattern output includes its date window, number of observed days, computed values, units and contributing observations. Rules represent associations and comparisons, with no causal or clinical guidance.

## Phase 3.1 voice timing

Successful transcription, conversation turn, review and speech requests can carry a `Server-Timing` header. Available metrics are `upload_read` (frontend proxy body read), `stt` (Whisper adapter, including the upstream request), `llm` (buffered reply), `extraction` (all extraction batches), and `tts` (provider and WAV validation). Fixed replies and cached playback can skip provider metrics. Values are milliseconds. The header carries no content or identifiers.

A local URL with `?voiceTiming=1` emits the `hercircle:voice-timing` browser event with only `stage` and `milliseconds`. The instrumented multipart path measures client upload completion separately. Playback intervals end at the media playing or speech synthesis start callback. The application does not persist the events. Use only fictional test material for benchmark runs.

## Phase 4 support circle

All routes use the caller’s verified session and user-scoped Supabase requests. The database procedure checks participant identity, current relationship, applicable scope and state transitions again. The Next.js same-origin proxy exposes these methods under `/api/checkin/support`.

| Method and backend path | Contract |
| --- | --- |
| `GET /api/v1/support` | Role-scoped connections, permissions, actions, history, feedback and preferences where authorized, plus the structured education library and action catalog. |
| `POST /api/v1/support/invite` | Patient provides an existing support account email and relationship type. Returns invitation ID. Invitation expires after seven days and only the named account can respond. |
| `POST /api/v1/support/invitations/{id}/{decision}` | Recipient accepts or declines. Patient can revoke. |
| `PUT /api/v1/support/invitations/{id}/permission` | Patient sets a named per-recipient scope and boolean `allowed`. This grants eligibility to receive individual shares. |
| `POST /api/v1/support/suggest` | Explicit patient request returns a draft ID. Reuses an eligible open draft. With consent, the model selects a bounded action key. The server maps the key to a practical message. |
| `POST /api/v1/support/share` | Patient approves an optional draft ID, relationship ID, share type, exact message and optional due date. Approval and publication are atomic and separately audited. |
| `POST /api/v1/support/actions/{id}/{decision}` | Patient cancels. Assigned supporter accepts, declines or completes a request in an allowed state. |
| `PUT /api/v1/support/actions/{id}/feedback` | Patient stores a rating and optional private comment for a completed action. Sharing any selected feedback uses the separate preview and share flow. |
| `PUT /api/v1/support/preferences` | Patient stores preferred and blocked action keys. |
| `POST /api/v1/support/ask` | Supporter submits a general question. Provider context contains the question and education library only. |

All payloads are validated by Pydantic. Outstanding actions with a due date expire at the end of that date in UTC. The API returns stable errors for rejected permissions, unavailable records, stale transitions and rejected message content.

## Supporter journey

- `GET /api/v1/journey` returns the actor’s connections and the sourced education library. Invite, accept, decline and revoke reuse Phase 4 support endpoints.
- `GET /api/v1/journey/{relationship}/preview` returns the patient’s current summary and eligible observation choices. `POST …/preview` previews a proposed category and observation selection. `PUT …/consent` saves those choices with a new consent version.
- `GET /api/v1/journey/{relationship}/summary` returns the authorized projection with date window, themes, history, observed improvements, ideas and reading suggestions. `POST …/suggestions` may rank suggested actions with Groq when separate AI processing consent exists. It checks current permissions again before returning.
- `GET|POST|DELETE /api/v1/journey/chat` reads, appends or clears the caller’s supporter chat. Writes are revision-checked. The assistant can see its own bounded conversation and the general article library.

The Next.js proxy exposes these endpoints at `/api/checkin/journey`. Existing task routes are legacy routes.

## Phase 5 Clinical

- `GET /api/v1/clinical/practice` returns practices, invitations and the authorized roster. `GET /api/v1/clinical/patient` lists the caller’s clinical connections.
- `POST /api/v1/clinical/practices` provisions an unaffiliated clinician’s workspace. `POST /api/v1/clinical/invite` sends a recipient-bound invitation within an active workspace.
- `POST /api/v1/clinical/connections/{id}/{accept|decline|revoke}` updates the patient’s invitation. `POST …/{id}/preview` and `PUT …/{id}/sharing` preview and save clinical scopes and an optional patient-recorded appointment date.
- `GET /api/v1/clinical/patients/{id}?days=7|30|90` uses a fresh authorized projection. `POST …/{id}/brief` requires report and AI permissions. `GET …/{id}/report` requires report permission, returns an attachment and rechecks consent before sending bytes.
- The clinician-facing patient ID is the connection identifier. Only a current authorized connection can access the observation projection. The application does not grant direct access to raw records.

## Phase 6 HerCircle at Work

- `GET /api/v1/employer` lists the authenticated employer's active organizations and available calendar-quarter start dates.
- `GET /api/v1/employer/{workspace}?quarter=YYYY-MM-DD` returns the synthetic marker, reporting dates, monthly totals and rates, survey percentages and denominators, recommendations, and illustrative program metadata.
- `GET /api/v1/employer/{workspace}/report?quarter=YYYY-MM-DD` streams the downloadable PDF from the same scoped, suppressed data. Both requests reauthorize the caller and use `no-store`.
- Dates must be the first day of a calendar quarter. Other query filters are rejected. An unavailable organization or quarter returns 404. Rates and survey denominators that are suppressed are null. Survey results distinguish suppressed values from unavailable data.
