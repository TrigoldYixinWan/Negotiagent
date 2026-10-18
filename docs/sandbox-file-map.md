# Sandbox implementation inventory

## New files

- `SANDBOX.md`: architecture, operation, boundaries and research assumptions.
- `.dev.vars.example`: local enablement and separate role credentials (no real secrets).
- `docs/sandbox-implementation-plan.md`, `docs/sandbox-file-map.md`: plan and inventory.
- `lib/negotiation-graph.ts`: shared graph, snapshot validators and Agenda projection.
- `lib/task-graph.ts`: isolated structured task generation.
- `lib/prepared-graph.ts`: existing Live Session preparation adapter.
- `lib/llm-client.ts`: shared existing OpenAI-compatible transport.
- `lib/sandbox/types.ts`, `config.ts`, `prompts.ts`: contracts and versioned research settings.
- `lib/sandbox/model.ts`, `fixtures.ts`, `demo.ts`: model adapters, synthetic cases and deterministic workflow.
- `lib/sandbox/preferences.ts`, `reference.ts`: annotation, ICL memory, calibration and independent reference builder.
- `lib/sandbox/matching.ts`, `evaluation.ts`, `feedback.ts`: assignment, stage metrics and sanitization.
- `lib/sandbox/splits.ts`, `access.ts`, `store.ts`, `d1-store.ts`, `pipeline.ts`: isolation, persistence and orchestration.
- `app/api/sandbox/route.ts`, `app/api/sandbox/feedback/route.ts`: role-separated researcher/optimizer APIs.
- `app/sandbox/page.tsx`: internal annotation/evaluation UI.
- `components/session/agenda.tsx`: minimal Topic → Argument Outline view.
- `drizzle/0007_sandbox_research.sql`, `drizzle/meta/0007_snapshot.json`: additive research/session graph schema.
- `scripts/sandbox-demo.mjs`: offline inspectable artifacts.
- `tests/sandbox.test.mjs`, `tests/sandbox-contracts.typecheck.ts`: offline behavior, SQLite integration and type-boundary tests.

## Changed existing files

- `app/session/page.tsx`, `components/session/preparation-shell.tsx`, `components/workspace-header.tsx`: Agenda/chat layout, empty preparation state and workbench link.
- `app/api/live-session/route.ts`, `app/api/live-session/chat/route.ts`: persist prepared graph and pass selected topic to chat.
- `lib/live-session.ts`, `lib/live-session-server.ts`: load and expose the session's own AssistantGraph only.
- `lib/negotiation-preparation.ts`: reuse the extracted model transport; existing preparation logic retained.
- `db/schema.ts`, `db/env.d.ts`, `drizzle/meta/_journal.json`: new tables, environment names and migration metadata.
- `package.json`, `tsconfig.json`, `.gitignore`: commands and generated/local-data exclusions.
- `tests/negotiation-preparation.test.mjs`: isolated Vite cache for parallel development.
- `LIVE_SESSION.md`: updated UI and model-configuration behavior.

Pre-existing preparation edits and sentence-rating removal were preserved. Previously staged deployment archives were not included in the new source publication.

## Verification

- 23 offline Sandbox tests and 2 existing preparation tests passed.
- TypeScript type checking and the production build passed.
- Applied the additive migration to local D1 without resetting existing data.
- Browser: researcher login, synthetic bootstrap, D2T custom correction/save-and-next, T2A task, good/flawed evaluations and Critic calibration.
- HTTP integration: custom correction exports two pairs; anonymous/incorrect-role requests return 401; optimizer response contains only the four allowed top-level fields.
- Live Session: prepared two synthetic labeled documents through a local mock LLM using the real API, verified the persisted graph, selected an Agenda topic and completed a chat turn. Desktop and 390px mobile layouts were checked; mobile document width equaled viewport width.
- No paid/external model calls were used for verification. Real-model scientific validity and researcher-chosen thresholds remain unverified.

Ignored local QA artifacts are under `output/playwright/` and `outputs/sandbox/`. Synthetic QA sessions/annotations are only in local D1, not production.
