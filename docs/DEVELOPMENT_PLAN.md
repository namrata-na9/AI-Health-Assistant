# Development plan

Work is gated by demonstrated acceptance. Phase 0 is design only. Implementation uses additive migrations in the existing development Supabase project, exclusively for synthetic demo data. Each phase updates development status, records tests run, and preserves the preflight baseline.

| Phase | Scope and dependencies | Acceptance gate |
| --- | --- | --- |
| 0 · Architecture and product design | Inspect the existing scaffold, document journeys, data and permission boundaries, contracts, risks and tests. | Eight requested documents are present and internally consistent. Owner approved the Phase 1 architecture decisions. |
| 1 · Foundation and onboarding | Use the existing project with pre-confirmed demo email/password accounts and four database-backed roles. Add role workspaces, auth, profile, schema migration and policy tests. Establish palette, accessible components, and reproducible pytest/Vitest/Playwright setup. | Seeded users can sign in and navigate permitted workspaces. A cross-role and cross-tenant request is rejected by API and RLS. Consent and timezone round trip. Frontend builds and typechecks. 320 px and keyboard flows pass. |
| 2 · Voice and confirmed records | Add YAML, PromptManager, provider adapter, audio controls, review, drafts and transactional confirmation. Requires approved staging and safety rules. | One hosted synthetic turn completes Autumn synthesis and transcription. Text and browser fallback are usable. Editing and selective confirmation save only selected records. Discard, expiry, replay and contradictory evidence tests pass. Audit and filesystem checks find no retained raw audio. |
| 3 · Patient dashboard | Six modules, manual entry and corrections, owner-only confirmed voice projection, CSV/XML import, deterministic patterns and optional AI wording, visit preparation. | Verified dates, units and reference ranges; no cycle predictions; accessible chart table; deduplicated imports; isolated data; Phase 2 regression passes. Assessment licensing and native integrations are deferred. |
| 4 · Direct registration, circle and support | Add independent verified registration, scoped invites and the support request lifecycle with static practical ideas and private feedback. Use in-app invitations with recipient-bound acceptance. | Invite can be accepted once by the intended account. Assignment/feedback behavior passes both positive and negative role tests. Revocation removes access in the next API and direct data read. |
| 5 · Clinics and exports | Add care invitations, scoped roster, treatment follow-up, authorized detail, and PDF export. Requires approved clinic enrollment and PDF scope. | Two seeded clinics show tenant isolation. Every export section requires current consent, including fresh checks prior to delivery. Verify PDF text, layout and absence of unauthorized sections. |
| 6 · Employer benefits and demo | Add independent benefit entitlements, synthetic cohort tiles, suppression, demo mode UX and presentation script. Run accessibility and reliability gates. | Suppressed values cannot be obtained through alternate filters, API payloads or direct data access. Demo completes under five minutes on the reference device. Hosted and synthetic fallback paths pass documented rehearsals. |

## Delivery procedure

- For each approved increment, implement contract and authorization tests with the change. Apply migrations to the existing synthetic development project or an isolated local test engine, verify them from empty and previously migrated baselines, and document forward recovery. Do not reuse the preflight table as app storage.
- Keep CI offline for provider calls. Use reversible test fixtures and existing local runtimes. Run hosted preflight separately on request and report actual live and mocked coverage separately.
- Before the presentation, rehearse consent, a corrected transcript, a partial confirmation, a shared support request, a scoped clinical PDF and an independent employer view. Label recorded or deterministic stand-ins. Collect only metadata-based latency and completeness.

## Stabilization and remaining implementation gates

### Phase 3.1 · Stabilize the patient experience

Reproduce dashboard failures with synthetic data, add regression cases, and run existing hosted isolation checks. Measure each observable voice stage. Compare device playback with Autumn and compare a lighter GPT-OSS candidate without changing defaults. Record observed results and blockers before starting the next phase.

### Phase 4 · Independent enrollment and support person

Implement verified direct registration and retry-safe patient profile provisioning, then invite existing or new support people through an expiring recipient-bound invitation. Build a requests inbox, practical education, assignment actions and patient-only feedback. Include revoke, expire, cancel, decline and completion states. Keep existing demo sign-in working.

Acceptance requires a patient to reach her dashboard through direct registration without an organization, and an existing patient to add or revoke a support person without changing ownership or creating duplicate records. Test mismatched/expired invitation acceptance, retries, request state transitions, unauthorized access, immediate revocation and private feedback under actual authenticated identities.

### Phase 5 · Clinician workspace and enrollment

Implement clinician invitations and roster provisioning, patient presentation by date and approved section, longitudinal trends, patient-reported treatment follow-up, visit preparation and scoped report generation. Use clinician and clinic access plus live patient consent, and keep private entries excluded unless a separately reviewed scope is approved.

Acceptance requires two clinic workspaces to remain isolated and a converted direct patient to keep the same identity and records. Show only authorized fields, date windows and provenance. Verify consent revocation for roster, timeline and report download, including during generation. Review report scope and clinic provisioning before implementation.

### Phase 6 · Employer benefits and synthetic analytics

Implement isolated benefit program configuration and an illustrative enrollment code. Employer views use synthetic aggregate fixtures exclusively, with fixed quarters and suppression. The patient account and its access remain independent of the example sponsorship.

Acceptance requires a reproducible employer demo and separate patient identity and clinical grants. Verify employer reporting through API and database tests, fixed reports, suppression, and responsive navigation. The example threshold defaults to ten and can be raised by the database administrator. Live eligibility and redemption require a subsequent approved scope.
