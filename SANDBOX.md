# Structural negotiation Sandbox

This is an experimental preparation and evaluation environment. It evaluates mappings, not rhetoric or final negotiation success. The existing React/Vinext, TypeScript, D1/SQLite and R2 stack is retained. Critic adaptation uses retrieved human preference examples; Agent iteration uses human-authored, immutable Skill versions. Model weights stay fixed. DPO/RLHF, automatic Skill optimization and additional database services are not implemented.

For the guided workflow and implementation boundaries, see [研究流程说明](docs/research-workflow.md).

## Architecture

```text
Documents available at cutoff + observable dialogue prefix
                         |
                    CaseSnapshot
                         |
       +-----------------+------------------------+
       |                                          |
Critic: candidate_generator                       |
       |                                          |
 D2T / T2A / A2E tasks                             |
       |                                          |
 Human A/B/TIE/NEITHER/CUSTOM C                     |
       |                                          |
 Validated preference_train records               |
       |                                          |
 Stage-specific PreferenceMemory                  |
       +----> Critic: reference_builder <----------+
                    |                             |
          immutable ReferenceGraph                |
             persist + read back                  |
                    |                    Task Agent (snapshot + Skill)
                    |                             |
                    |                      AssistantGraph
                    |                       /           \
                    |               Preparation browser  |
                    |               Topic -> Argument    |
                    |                    -> Source        |
                    +-------------------------------+----+
                                                    |
                                     D2T / T2A / A2E evaluator
                                                    |
                                      InternalEvaluationReport
                                                    |
                                      toOptimizerFeedback()
                                                    |
                                       safe aggregate feedback
                                                    |
                                       Human-authored Skill revision
                                                    |
                                       Compare against pinned reference

Future dialogue -> separate archive table (no model-input reader)
```

## Run locally

From the repository root, with the existing dependencies installed:

```sh
node scripts/sandbox-demo.mjs
node --test tests/sandbox.test.mjs
node --test tests/negotiation-preparation.test.mjs
node node_modules/typescript/bin/tsc --noEmit
npx vinext build
```

Equivalent npm scripts: `npm run sandbox:demo`, `npm run test:sandbox` and `npm run test:preparation`. `npm run test:research` runs both suites sequentially. All automated tests and the demo work without model credentials; unexpected network model requests fail the offline tests.

The demo writes `outputs/sandbox/preference-memory.json`, `critic-calibration.json`, and separate good/flawed `*.internal.json` and `*.optimizer.json` artifacts. The internal artifacts are researcher-only, even though this fixture is synthetic. Fixed fixture timestamps, prompts, configuration and mock responses produce repeatable scores. These synthetic scores are implementation checks, not evidence of evaluator validity.

For the web workbench, apply the new migration once to the local D1 database after building:

```sh
node node_modules/wrangler/bin/wrangler.js d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0007_sandbox_research.sql
```

A fresh database also requires the earlier migrations in numeric order. Do not replay already applied migrations. Hosted Sites migrations are applied during deployment.

Copy `.dev.vars.example` to the ignored `.dev.vars`, set `SANDBOX_ENABLED="true"`, and configure distinct random `SANDBOX_RESEARCH_TOKEN` and `SANDBOX_OPTIMIZER_TOKEN` values of at least 32 characters. Keep the file untracked. Start:

```sh
npx vinext dev --host 127.0.0.1
```

Open `http://localhost:3000/sandbox`, enter the researcher token, and load the synthetic fixture. The **Learning loops** tab presents Critic calibration and Agent Skill iteration together. **Human feedback** collects explicit preferences; **Evaluation** retains the existing single-run tools. The normal `/session` screen displays the preparation map and existing chat. The Sandbox screen is a separate internal workbench, not a replacement for the removed sentence-like/dislike feature.

With the local server running, `npm run research:smoke` exercises the HTTP workflow. It creates clearly labeled synthetic development runs and a Skill revision in the local database. It does not submit a human audit or claim a measured learning gain. Set `RESEARCH_SMOKE_ORIGIN` to override the local origin. Credentials are read from `SANDBOX_RESEARCH_TOKEN` or the ignored `.dev.vars` and are never printed.

## Contracts and provenance

`lib/negotiation-graph.ts` defines `CaseSnapshot`, `DocumentRef`, `DocumentChunk`, `TopicNode`, `ArgumentNode`, `OpponentScenario`, `EvidenceNode`, `MappingGraph`, `AssistantGraph` and the Agenda projection. `lib/sandbox/types.ts` adds preference, reference, report, optimizer, split and run contracts. Runtime parsers validate model and imported data; TypeScript alone is not the trust boundary.

Snapshot construction selects documents by `availableAtTurn` and dialogue by `asOfTurn`. Future turns are returned separately. Parsers reject future-prefix turns and unexpected snapshot fields. Register the actual availability of a document version: do not backdate a document edited after the cutoff. Evidence offsets are end-exclusive JavaScript UTF-16 code-unit offsets within the frozen chunk text. Every quote must exactly equal `chunk.text.slice(start,end)` and the chunk must belong to an available source document.

Arguments separate outline, claim, premises, assumptions, qualifiers, stance, relation, opponent scenarios and evidence links. Topic and argument arrays encode many-to-many links. Argument relations are explicit edges. A quoted span can support multiple arguments through distinct evidence edges; matching does not reward duplicated edges for one target.

Reference nodes carry a canonical realization, alternatives, required flag, positive importance and provenance. References record the snapshot hash, Critic identifier, prompt version, memory version, timestamp and content hash. The repository and SQL triggers disallow reference mutation. New reference versions receive new content-addressed IDs.

## Human preference workflow

1. Select `preference_train` or `critic_validation`, then D2T, T2A or A2E.
2. Request the next task. Both alternatives are generated from exactly the same saved context; the Critic prompt requests meaningful competing interpretations.
3. Inspect sources, observable dialogue and any selected target topic/argument.
4. Choose A, B, TIE, NEITHER, or write a complete structured Candidate C. Add configurable reason tags and an optional note.
5. Enter an annotator identifier. Explicitly mark human audit ACCEPT when the annotation is validated, then save and advance.

CUSTOM is a first-class mapping, not a note. Memory exports derive C>A and C>B. TIE and NEITHER remain stored but do not fabricate a winner. Only validated preference_train records audited ACCEPT or MINOR_EDIT enter ICL memory; MAJOR_EDIT and REJECT can be recorded via the researcher API but cannot be marked validated. This version's UI provides ACCEPT validation; more detailed audit management can use the same API contract.

`buildPreferenceMemory`, `retrievePreferenceExamples`, `buildCriticContext`, and `calibrateCritic` live in `lib/sandbox/preferences.ts`. Collections are separate by stage. V1 retrieval filters stage, source split and scenario/session metadata, then ranks lexical overlap. `PreferenceRetriever` is the adapter boundary for later semantic retrieval. No model weights are updated.

## Critic and model adapters

`lib/sandbox/prompts.ts` versions separate candidate-generator and reference-builder prompts and call paths. ReferenceBuilder has no AssistantGraph parameter; unexpected runtime fields are rejected before a model call. The task generator in `lib/task-graph.ts` receives a validated snapshot, selected Skill, configuration and model transport, with no research repository capability. Optional snapshot `taskContext` freezes the user's role, goals and constraints alongside the available materials.

`ModelAdapter` has real OpenAI-compatible, deterministic mock and cached implementations. Real calls reuse `resolveLlmConfig` and `lib/llm-client.ts`. Configure the existing server `LLM_API_URL`, `LLM_API_KEY` and `LLM_MODEL`, then select Configured LLM in the workbench or send `engine:"real"`. Large inputs fail explicitly at `maxInputCharacters`; nothing is silently truncated. Model errors and malformed JSON do not silently become mock output.

Cache identity includes endpoint/model, operation, prompt/version, structured input and generation parameters. Researcher-owned cache records are isolated from normal document/session storage. Pin immutable provider model versions when available; temperature zero alone is not a guarantee of reproducibility.

## Evaluation

- **D2T:** pairwise topic meaning and document-link compatibility, then deterministic maximum-weight bipartite assignment. Report precision, weighted required-topic coverage and F-score. Optional references can earn precision credit without creating a required-coverage penalty.
- **T2A:** pairwise semantic, matched-topic, stance and argumentative-relation compatibility. Weights, thresholds and the semantic floor are configuration, not embedded research constants. Assignment prevents repeated credit. Diagnostics include missing, incorrect, duplicate, wrong-topic, wrong-stance and wrong-relation arguments.
- **A2E:** verify source document, chunk, exact quote, linked target and plausible evidence relation before any credit. Missing or fabricated provenance forces zero grounding. One-to-one evidence matching also measures required-reference evidence coverage; valid but irrelevant extra evidence cannot inflate the score.

`TopicMatcher`, `ArgumentMatcher` and `EvidenceRelationJudge` separate semantics from assignment. Deterministic implementations are explicitly limited fixture checks. Optional model-backed matchers and relation judgments use the same model adapter/cache. Raw pairwise matrices are present only in InternalEvaluationReport. The current edge diagnostics check argument-edge endpoints; richer edge-level topology metrics are not yet scored separately from node relation compatibility.

Versioned demonstration parameters live in `lib/sandbox/config.ts`. Researchers can pass a full ExperimentConfig in the workbench or API. `criticAgreementThreshold` defaults to `null`: calibration reports agreement, sample count, exclusions and predictions, with no invented pass criterion. CUSTOM and NEITHER annotations are excluded from the A/B/TIE agreement denominator; UNCERTAIN predictions do not count as agreement.

Calibration evaluates each eligible validation pair twice: without demonstrations, then with stage-specific training examples. The current pair's human label stays outside model input. Same-scenario/session examples and validation labels cannot become training memory. Saved calibration records include baseline/conditioned agreement by stage, sample counts, retrieved record IDs, configuration hash, model, prompt and memory versions. The UI can reopen historical calibration results. This agreement check measures preference judging; reference-building quality still requires a separate human audit.

## Skill iteration and reference audits

`lib/assistant-skill.ts` defines bounded D2T/T2A/A2E instructions plus author, rationale, parent and source development runs. The content hash identifies an immutable revision, and those instructions actually enter the Assistant system prompt and model cache key. `save_skill` requires an existing parent; final-test runs cannot be cited as revision sources. No code automatically copies hidden references into Skill instructions.

Run a development baseline, select a different Skill, then use **Compare selected Skill**. Supplying `baselineRunId` pins the existing reference and its preference memory, even if new annotations have since been saved. The backend rejects comparisons across snapshots, scoring configurations, model/evaluator versions or non-development modes. A comparison records both Skill versions and the baseline run ID. Stored development runs can be reopened after a page reload.

The human reference audit panel exposes the frozen reference to the researcher and records ACCEPT / MINOR_EDIT / MAJOR_EDIT / REJECT, reviewer and explanation. These append-only records are separate from evaluation scores. Edit decisions mean a correction is needed; they do not silently change the reference. A rejected reference remains reproducible and must not be treated as an accepted benchmark merely because the Agent scored well.

Skills, calibration records and reference audits use the existing generic `sandbox_records` table. No additional migration is required beyond `0007_sandbox_research.sql`. New API actions are `targets`, `save_skill`, `read_run` and `audit_reference`; `run` accepts `skillId` and optional `baselineRunId`.

## Visibility and dataset separation

Document `public`/`only_me` labels describe negotiation disclosure. They are independent of experimental visibility. An only_me document may be observable to the Task Agent while the reference graph and future turns remain hidden.

Research tables are `sandbox_cases`, `sandbox_future_dialogue`, `sandbox_records`, `sandbox_references` and `sandbox_runs`. Normal Assistant/document/session routes do not read them. The backend uses capability-separated modules, explicit route authorization and separate tokens; this is application-level isolation within the existing Worker, not an OS security boundary against a malicious server operator.

All `/api/sandbox` operations require `SANDBOX_ENABLED` and the researcher bearer token. The optimizer token cannot access that endpoint. `/api/sandbox/feedback?runId=...` accepts only the optimizer token and returns `toOptimizerFeedback(report)`: scores, enumerated failure frequencies and fixed recommendation tags. No case/source IDs, text, references, matrices, examples, arbitrary model recommendations or manifests cross that boundary. Do not hand the researcher credential or internal artifacts to an optimizer or Task Agent. Hosted Sites sign-in remains in place in addition to these narrower research roles.

Split assignments are disjoint by **both scenario and session**. `preference_train` is eligible ICL data; `critic_validation` measures human agreement; `sandbox_dev` is hidden development evaluation; `final_test` requires explicit `mode:"final-evaluation"` for import/read/run. The workbench does not list final-test cases. Metadata-only split validation checks the complete registry without loading final-test source contents. Cross-split insertions also fail at the SQLite trigger. `futureTurns` are stored in a separate table and are never loaded by the evaluation path.

Use protected `POST /api/sandbox` with `action:"import"`, `manifest:{version,entries}`, and `cases:[{snapshot,split,futureTurns}]` to register researcher datasets. Snapshot IDs are immutable; a changed time point or source version needs a new ID with the same true scenario/session assignment. Use `action:"next"`, `"annotate"`, `"memory"`, `"calibrate"`, and `"run"` for the respective workflow. A run's full report is researcher-accessible with `GET /api/sandbox?runId=...`; optimizer access uses the separate feedback route. No final-test run occurs automatically.

## Reproducibility and existing Live Session

Every run persists a manifest containing run ID, assistant Skill version, Critic prompt version, memory version, reference ID, split version, configuration version/hash, snapshot hash, model identifiers, generation configuration, mode and timestamp. SQL foreign keys require the reference to exist before a run can be stored. Orchestration persists and verifies it before generating the Assistant response.

Live Session preserves the existing batched public/owner preparation and chat APIs. `lib/prepared-graph.ts` adapts its coordinated issue plan into the shared graph, freezes source chunks, and stores it in `session_assistant_graphs`. The preparation browser uses topic titles as the navigation structure, exposes argument outlines, assumptions, limits and evidence relations, and highlights exact quotations in frozen source passages. Quote location is checked independently of the Agent's interpretation; context-only passages do not count as support. Selecting a topic sets chat context; exact-source chat requests still use the existing source channel. Legacy preparations retain the Agenda fallback until re-prepared.

Skill selection currently applies to native Sandbox generation. Live Session retains its existing preparation adapter; saving a research Skill does not activate it in live sessions. Navigation and live interaction do not update model weights, preference memory or Skill rules.

The preparation adapter is intentionally conservative: its backend claim is the existing recommended move, and automatically selected passages are labeled **context**, not asserted entailment. It does not invent unsupported opponent scenarios or relationships. Native structured graph generation is available in the Sandbox real-model path. Researchers should validate or replace this live adapter before treating its score as evidence about argument quality.

## Researcher validation still required

- Case/scenario identity, document availability timestamps, complete observable prefixes and split independence.
- Human annotation protocol, annotator agreement, candidate diversity and acceptable-reference alternatives.
- Semantic matcher and evidence-judge validity, model/version pinning, thresholds, weights and calibration acceptance criteria.
- Private-data handling at the configured external LLM provider.
- Capacity limits: 200 graph nodes per evaluated stage; configurable full-input model budget; no silent truncation.
- Rhetorical quality, negotiation outcomes, automatic Skill optimization and learned Critic parameters are intentionally outside this implementation.
