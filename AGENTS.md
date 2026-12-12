# HerCircle workspace instructions

Phase 6 HerCircle at Work implementation is authorized. Review [development status](docs/DEVELOPMENT_STATUS.md) and stop after Phase 6. Scope each change to the approved phase and its acceptance criteria.

## Working baseline

- Preserve existing root environment files, the preflight Python requirements and the scripts under `scripts/`. Use [SETUP.md](SETUP.md) for runtime setup and live preflight. Check for local changes before editing. Git may be unavailable in a copied workspace.
- Use synthetic fixtures in the existing development Supabase project. Keep the frontend lockfile current when adding approved dependencies. Keep secrets in environment variables and out of logs, examples, frontend bundles, and test artifacts. Use mocked providers for routine tests. Run live checks explicitly with a small request budget.
- Keep one Next.js application, one FastAPI application, and Supabase Auth/Postgres. Put prompts in editable Markdown under `backend/prompts/` and model, voice, and conversation settings in YAML. Validate structured model output with Pydantic and keep provider code separate from orchestration and domain rules.
- Require explicit patient confirmation for records extracted from conversation. Treat omissions as unknown. Enforce consent and authorization in FastAPI and the database. Keep raw audio ephemeral. Exclude autonomous diagnosis and prescribing.
- Maintain accessible keyboard and text alternatives for voice flows. Test negative authorization paths and transaction boundaries alongside successful flows.

## Design references

- [Product requirements](docs/PRODUCT_REQUIREMENTS.md)
- [Component architecture and AI lifecycle](docs/ARCHITECTURE.md)
- [Database and policies](docs/DATABASE_DESIGN.md)
- [API contracts](docs/API_CONTRACTS.md)
- [Development phases](docs/DEVELOPMENT_PLAN.md)
- [Test plan](docs/TEST_PLAN.md)
