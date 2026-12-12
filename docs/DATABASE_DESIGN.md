# Database design

Supabase Auth owns identities. Application IDs are UUIDs. All instants use `timestamptz`, and uncertain event dates retain nullable date and precision fields. Include `created_at` and applicable updated timestamp or version columns. Keep audit and internal workflow tables in a non-exposed schema. Apply additive migrations and seed only synthetic data in the existing Supabase development project. The [Phase 1 migration](../supabase/migrations/202612060001_foundation.sql) creates eight namespaced tables. Phase 1 keeps confirmed symptoms patient-only. Relationship and grant metadata is present, while delegated health-record retrieval awaits its later API and policy implementation.

## Entities and indexes

| Entity | Data and relationships | Integrity and access paths |
| --- | --- | --- |
| `profiles` | One per Auth user. Preferred name, IANA timezone and optional self-described life stage. | PK also references Auth ID. Roles live separately. |
| `workspaces`, `workspace_memberships` | Clinic or employer-demo workspaces. User memberships with role and lifecycle. | Unique workspace/user/role. Index user, role, active status. Constrain roles to compatible workspace types. |
| `clinic_patients` | Active clinic enrollment of a patient linked to one workspace. | Unique clinic/patient. Index patient and active clinic roster. Enrollment alone grants no record access. |
| `processing_consents` | Current patient choices for voice processing, conversational AI and inclusion of confirmed history. | PK patient/purpose. Explicit grant or revoke with policy version and timestamp. Append audit events. |
| `sharing_grants` | Patient, recipient user, optional clinic, exact scope, optional expiry, revision and revocation. | Unique active scope per owner/recipient/context, treating null context consistently. Index recipient/scope and patient/grant state. Recipient clinic membership and patient enrollment must match the scoped clinic. |
| `circle_memberships`, `circle_invites` | Patient and named family/partner relationship. In-app invitation binds the authenticated recipient account, expiry and acceptance. | Unique patient/supporter; index active members and recipient pending invitations. Single-use acceptance verifies the authenticated recipient. |
| `support_preferences` | Patient-selected support categories and text intentionally publishable to a circle member with a grant. | Index patient. Never auto-populate from transcripts. |
| `conversation_sessions`, `conversation_turns` | Patient-owned session and chronological patient text/assistant reply with prompt, schema and provider metadata. | Index owner/recent sessions and session/sequence. Expiry index. No relational link from permanent records that prevents prompt transcript purges. |
| `extraction_drafts`, `extraction_candidates` | Short-lived drafts tied to owned turns with version, expiry and terminal state. Candidate values and field-level evidence spans remain draft-only. | Unique draft/ordinal, partial index pending owner/expiry. Internal staging ensures source ownership by construction. |
| `symptom_records` | Confirmed patient record with code, nullable severity, timing, frequency and notes. Keep confirmation timestamp, provenance type, opaque source ID and prompt version, without transcript content. | Unique non-null source candidate ID, index patient/event date/id and patient/code/date. Severity constrained to 0–10. Index patient/confirmation timestamp for unknown occurrence dates. |
| `record_revisions` | Patient corrections and withdrawal history with actor and change timestamp. | Unique record/version. Only current non-withdrawn values feed standard views and exports. Sensitive previous values follow the reviewed retention policy. |
| `treatment_entries` | Patient-entered treatment name, optional dates, usage and reported effects. | Index patient/start date. Enforce date order when both known. |
| `support_requests`, `support_feedback` | Patient owner, assigned member, editable request text and lifecycle. Feedback visible to patient alone. | Index assignee/status and owner/created; one feedback entry per request. Validate assignee belongs to owner's active circle. |
| `report_events` | Subject, actor, clinic context when applicable, period and generation status. | Index patient/created. Store metadata, not PDF bytes. |
| `employer_metric_fixtures` | Synthetic values keyed by employer workspace, fixed cohort and window. | Unique workspace/metric/cohort/window. Enforce a count floor of 10 at the fixed projection. Dataset has no patient FK or join path. |
| `audit_events`, `idempotency_keys` | Internal actor, target, purpose and event metadata. Request keys bind actor, operation and payload hash. | Index audit owner/created and event types; unique actor/operation/key, expiry index. Keep sensitive narrative and credentials out. |

## Roles, consent and RLS

Use default deny. Enable RLS on application tables. Grant `anon` no app data access. Users can act in multiple roles, but each request binds an explicit resource and relevant workspace. Workspace membership, active relationships and consents are database state. Check all relevant predicates in API and database, with PostgreSQL deriving actor from `auth.uid()` for JWT-backed operations. Treat absent, expired and revoked grants as false.

| Resource | Read rules | Mutation rules |
| --- | --- | --- |
| Profile and consent | Owner sees private fields. Clinician receives minimal identity in a scoped roster projection. | Patient updates own profile and manages own consent. Membership is provisioned by privileged fixture/admin workflow. |
| Sessions and drafts | Patient reads own active data. No delegate access. | Stage AI drafts separately via an authorized user-scoped path to be designed in Phase 2. Patient confirms or dismisses through purpose-specific RPCs. |
| Symptoms and treatments | Owner or active clinician with matching clinic relationship plus respective `clinic.symptoms.read` or `clinic.treatments.read`. | Patient alone confirms, corrects, withdraws or manually creates records via RPC. Clinician has read access only. |
| Circle and preferences | Patient owner. Supporter sees own active relationship and explicit `circle.preferences.read` projection. | Patient issues/revokes invite and grants. Authenticated recipient accepts in-app once before expiry. |
| Support requests | Patient owner or assigned supporter with current membership and `circle.requests.receive`. | Patient creates or cancels. Current assignee can complete or decline; owner acknowledges or adds private feedback. Allowed transitions are enforced. |
| Reports | Owner or clinician with `clinic.reports.export` plus grants for every included section. | API generates from authorized snapshot. Report audit write in restricted procedure. |
| Employer fixtures | Keep raw fixtures private with no authenticated table grants. Expose only a scoped projection that checks active employer-demo membership, allows approved cohorts, and returns null for suppressed values. | Fixture provisioning only. No patient joins. |

Use separate policies per operation, with `USING` and `WITH CHECK` where applicable. Revoke unrestricted table writes for sensitive resources. Prefer security-invoker queries. When privileged transactional access is required, place definer logic in a private schema, set empty search path, fully qualify references, revoke PUBLIC execution, and grant only narrow access through vetted invoker entry points. Ordinary operations use the caller's JWT. Additional database credentials require a demonstrated need and separate review. Test the inventory of exposed RPCs and grants alongside RLS, including both API and direct Data API paths. [Supabase RLS guidance](https://supabase.com/docs/guides/database/postgres/row-level-security)

## Atomic operations and retention

- Confirmation locks or version-checks the draft and verifies owner, expiry, candidate membership, patient consent as applicable and pending status. In one transaction it writes only the confirmed selection, appends audit metadata, and marks remaining candidates rejected. Retried matching requests return the same result. Conflicting payload reuse or stale versions fail. An explicit empty discard writes no symptom rows.
- Recheck processing consent after a provider call and before staging its result. If consent changed during the call, discard the pending output and return a consent error. A conversation's deletion or expiry also prevents staging into it.
- Revocation takes effect for subsequent protected reads and writes. Sensitive cross-user writes serialize against the relevant active grant or lock participant state while checking authorization. Reports recheck authorization before delivery. Concurrent in-flight reads and already downloaded copies are disclosed limits of revocation.
- Candidate evidence, transcripts and assistant text are time-limited. Proposed demo expiry is 24 hours for drafts and 7 days for conversation text. Use scheduled bounded purges with an injectable clock in tests. Raw audio has no persistence. For multipart processing, ensure temporary buffers or spool files are closed and removed. Retain only required metadata after purge. Confirmed records, revisions, consent event history, and deletion/backup policy require owner review.

## Phase 3 patient tracking

[`202612060003_patient_health.sql`](../supabase/migrations/202612060003_patient_health.sql) adds `hercircle_health_entries`, an owner-only table keyed to a patient role. Entries have a kind, observation date, label, validated optional details, privacy flag, timestamps, and optimistic version. Phase 2 `hercircle_confirmed_checkins` remains canonical for confirmed voice observations. The dashboard projects these at read time with check-in provenance and a confirmation timestamp. An unambiguous full date in confirmed evidence for a period start or end can populate the corresponding calendar boundary. Other onset descriptions remain free text. Unknown occurrence dates cannot feed dated calculations. The Phase 1 symptom projection is excluded from the dashboard read to avoid counting the same voice observation twice.

- Tracking kinds are mood, period, sleep, symptom, treatment, lab and quality of life. Details hold bounded structured fields. Period spans require explicitly entered dates and historical cycle length uses distinct consecutive reported starts. Lab result values keep their original units and reported numeric or text references. Treatment bands require explicit start and end dates. No assumptions about ongoing use are made.
- `source`, `source_ref`, `source_key`, patient identity and creation time are immutable through user updates. CSV/XML adapters normalize rows before fingerprinting. References are stable within the import namespace for a given patient. Without a reference, the canonical typed row is the dedupe key. Conflicting references are reported and the existing record is preserved. Imported records support manual corrections while keeping the original provenance.
- RLS permits only patient ownership. Family and clinician grants elsewhere do not apply to this table. Sexual and urinary entries are marked private by default, and private entries are excluded from insights and visit notes. No sharing, report publication or analytics export route exists for this data in Phase 3.
- A future import provider can translate an explicit external ID and source namespace into canonical typed records with user review, consent, timestamps, and idempotency. Native connectors and source credentials are out of scope.
- For Phase 4, a future support feedback record can reference a patient-owned quality-of-life observation and the related support request when one exists. Keep requester, respondent, timestamp, helpfulness and optional comments separate from a general voice transcript. Apply scoped authorization before any disclosure.
- Future assessments should pair a versioned instrument definition (instrument ID, version, language, release/license metadata and scoring specification) with owner-scoped administrations, explicitly answered item IDs, scoring provenance and completion times. Do not turn voice observations into assessment answers. Official wording, administration and scoring remain blocked on licensing and clinical review. Phase 3 does not store or display official questionnaires.

## Planned identity and enrollment boundaries

| Concept | Ownership, constraints and access |
| --- | --- |
| Patient identity | One patient profile per authenticated subject, with no required workspace or sponsor. Provisioning must never permit arbitrary role assignment. Existing record ownership keys stay the same. |
| Organization membership | Unique actor/workspace membership for staff and administrators with active and revoked states. Membership gives workspace access only. |
| Care enrollment | Recipient-bound invitation with an expiry and one-time acceptance. Relationship references the patient and relevant clinical workspace. Separate section-scoped grants authorize disclosure. |
| Benefit entitlement | Optional patient-owned eligibility period, opaque benefit reference and sponsor program. Unique redemption token digest and retry-safe accept. Provide a narrow benefit administration projection without health data or patient activity. |
| Support authorization | Patient-owned relationship and independent consent scope. Requests enforce active membership, assignment and allowed transitions. Patient feedback is owner-only unless a future explicit share operation is approved. |
| Employer dataset | Synthetic fixture data keyed solely by program, cohort and period. No patient foreign keys or ownership joins. |

The enrollment model is a design requirement. Phase 3.1 adds no hosted schema and deploys no new RLS grants.

## Phase 4 support circle implementation

Migration `202612060004_support_circle.sql` reuses `hercircle_relationships` and `hercircle_sharing_grants`. Recipient-bound invitation rows preserve pending, accepted, declined and revoked status. Existing accounts with the technical `family` role can represent any type of support person. An invitation is visible only to its participants. Acceptance requires the invited account, is serialized, and grants no sharing scope by default.

Separate support action, event, private feedback and preference tables are default-deny. Supporter action reads require the intended recipient, active relationship, current scope, a share approved for the current acceptance, and a visible action state. Stale, expired or revoked shares cannot be acted on. Cancelling or revoking outstanding actions leaves patient history. Reconnecting does not expose records shared during an earlier relationship. Approved copy is stored separately from medical records. The server rejects common sensitive patterns in practical requests, uses catalog text for AI drafts, and requires a patient preview for manual messages. Pattern filtering cannot recognize every sensitive fact in free text.

Education fixtures are versioned JSON with no patient linkage. Private feedback and preference rows have patient-only read policies. Supporter Ask HerCircle does not query patient data.

## Supporter journey privacy boundary

Migration 005 uses existing accepted relationships and adds versioned consent, an owner-visible consent log and a supporter-only short chat. A consent update stores approved source references, never narrative text. The read procedure authorizes the requester against the current accepted relationship and limits the result to fixed theme codes, date and coarse comparison signal for individually approved eligible observations. Edits require approval of the new source version. Raw health-table RLS stays in place. Old share decisions become inaccessible after disconnecting. Summary and idea caches are bounded in the API process and can only be consulted after the current database projection is authorized.

## Phase 5 Clinical authorization

Migration 006 adds clinical invitations with consent scope, revision and an optional patient-recorded appointment date. Existing clinic workspaces, clinician memberships and patient-clinician relationships are reused. An unaffiliated clinician can provision a personal practice workspace. Invites expire after seven days and bind the existing patient account. An accepted invitation starts without sharing scopes.

Clinical reads require the right clinician, an active practice membership and relationship, and current patient scopes. Patient previews are available only to the patient. The SQL projection excludes private rows, sensitive sexual and urinary data and raw check-in evidence, and includes only approved fields by section. Confirmed voice rows are scoped by their confirmation period when an occurrence date is unavailable. Patient health-table RLS remains owner-only. Revocation invalidates access to reports and cached briefings on later reads.

## Phase 6 Employer reporting

Migration 007 creates employer programs, monthly fixture totals, and quarterly survey fixture counts. The workspace FK requires `employer_demo`. Fixture keys contain an organization, time period and fixed metric only. They have no link to patient accounts, observations or program usage. Primary keys cover the organization and reporting period.

RLS is enabled and raw-table privileges are revoked from browser roles. The secured RPCs expose active employer workspace membership only. The report RPC projects a single calendar quarter and withholds enrollment, engagement or survey figures when either side of the count is below the program minimum. A withheld survey returns neither a percentage nor respondent count. Export uses the same RPC. Database administrators can raise the example threshold from its default of ten. The metric data and sponsorship are illustrative, and the threshold alone cannot guarantee anonymity.
