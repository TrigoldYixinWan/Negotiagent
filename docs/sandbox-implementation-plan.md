# Sandbox implementation plan

## Repository findings

- React 19 / Vinext / TypeScript, npm lockfile, Cloudflare D1 (SQLite/Drizzle) and R2.
- Existing concepts: `PreparationDocument`, `DocumentVisibility`, `PreparationRun`, `NegotiationBrief`, `PreparedModules`, session chat and source retrieval.
- Existing LLM transport is an OpenAI-compatible HTTP endpoint configured by `resolveLlmConfig`.
- Existing tests use Node's test runner with Vite's TypeScript loader. No applicable AGENTS.md or AGENTS.override.md was found in this checkout or its ancestors.
- Preserve the existing uncommitted preparation and feedback-removal work.

## Implementation sequence

1. Add shared, validated snapshot/graph contracts and an Agenda projection. Keep future dialogue outside snapshots.
2. Add isolated Sandbox types, versioned prompts/config, model adapters and deterministic fixtures.
3. Implement three-stage preference tasks, first-class custom corrections, validated training-only memory and Critic calibration.
4. Implement independent reference construction, immutable persistence, split checks, deterministic assignment and per-stage evaluation.
5. Add the single aggregate-only optimizer boundary, run manifests and content-addressed model caching.
6. Add additive D1 tables, protected researcher APIs and a small internal annotation/evaluation workbench.
7. Adapt prepared Live Session output into the shared AssistantGraph; show only Topic → Argument Outline alongside existing chat/settings.
8. Run offline unit/integration tests, type/build checks and browser checks. Document demo commands, research assumptions and intentionally unimplemented optimization.

## Boundaries

- No tuning, DPO/RLHF, automatic Skill optimization or final-outcome scoring.
- Existing public/only_me labels describe document sharing; experimental split/visibility is an independent boundary.
- Sandbox storage is unavailable through ordinary document/session APIs. Hidden reference/report access requires a separate researcher credential and explicit enablement.
- ReferenceBuilder accepts only a validated current snapshot and eligible human demonstrations, never AssistantGraph. Persist the reference before generating/evaluating the task output.
- `final_test` requires explicit final-evaluation mode. All fixture/demo tests run without credentials or network.
- Demo weights, mock semantics and synthetic preferences are examples requiring researcher calibration, not validated research results.
