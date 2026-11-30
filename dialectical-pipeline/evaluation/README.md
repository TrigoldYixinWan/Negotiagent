# Three-Arm Comparison & Preparation Replay Evaluation

This module evaluates whether frozen argument graphs, selection trajectories, and decision cards improve hotspot coverage, change verification costs, and supply actionable negotiator moves. Automated metrics and human participant measures are reported separately under identical role permissions, pre-meeting cutoffs, and display byte caps.

## Files & Research Roles

| File | Purpose |
| --- | --- |
| [`negotiation-chatbot-baselines.mjs`](negotiation-chatbot-baselines.mjs) | Context packing, retrieval, execution, and citation parsing for both chatbot arms via `runNegotiationChatbotComparison`. |
| [`negotiation-prep-replay.mjs`](negotiation-prep-replay.mjs) | `scorePreparationDiagnostics` scores displayed points directly; `scorePreparationSet` replays bundle selection trajectories from frozen caches. |
| [`semantic-link-experiment.mjs`](semantic-link-experiment.mjs) | Masked-field experiment across relation links and argument attributes, supporting plan-only inspection or full execution. |
| [`semantic-link-evaluation.mjs`](semantic-link-evaluation.mjs) & [`semantic-argument-evaluation.mjs`](semantic-argument-evaluation.mjs) | Validates conflict/attack/argument attributes and citations with strict exact-span and relaxed span containment scores. |
| [`replay.mjs`](replay.mjs) | Offline replay CLI printing per-`SELECT` prefix costs, hotspot F1, marginal gains, and final `STOP` metrics. |

## Three Compared Arms

- `dialectical_assist` uses the dual-layer snapshot graph, subgraph selection policy/skill, and four-slot decision brief.
- `chatbot_long_context` packs the full authorized documents from the frozen snapshot into the prompt, logging `input_budget_exceeded` if oversized while preserving arm comparisons.
- `chatbot_hybrid_rag` ranks authorized passages using BM25 + dense embedding reciprocal rank fusion (or explicit query-term coverage / `rerank(query, passages)`), with an explicit sparse fallback when embeddings are omitted.

Both chatbots share `chatbotModel` from config, with `chatbotBudgets` and optional `chatbotArmBudgets` controlling input limits. Output length is bounded by `budgets.maxBriefBytes` (recording `display_budget_limited` and omitted items when exceeded). `status`, packing counts, token usage, and `elapsedMs` are recorded independently.

## Frozen Gold & Evaluation Rubric

`run.mjs --gold` reads gold annotations only after candidate generation, card rendering, and both baselines finish. Gold entries are keyed by `bySnapshot[snapshotId]` and may include `attackPairs`, `claimAudit`, and `reference` (validated against `caseId`, `familyId`, `snapshotId`, and `sourceSha256`). Shared `hotspots: [{id, weight}]` require positive weights, while each arm keeps its own `assessments` and `hotspotMatches`.

| Metric | Computation |
| --- | --- |
| `hotspotCoverage` | Maximum-weight 1-to-1 matching between grounded displayed items and extracted hotspots. Precision = matched items / displayed items; weighted recall = matched weight / total hotspot weight; F1 = harmonic mean. |
| `hotspotCoverage.groundedRelevantPointRate` | Count of grounded displayed points matching at least one hotspot divided by total displayed points. |
| `effectiveResponse` | Reports passed count, assessed count, unjudged count, and rates for `faithfulness`, `actionableSpecificity`, and `conciseness`. |
| `citationDiagnostics` | Tracks invalid citations and unresolved ambiguous quotes separately; invalid/ambiguous points count against faithfulness. |
| `cognitiveOverhead` | Tracks misleading noise rate, non-contingency redundancy, display text bytes, distinct evidence spans, verification units, and document hops. |

Chatbot citations accept `context` or 1-based `line` hints matching visible model inputs. Missing gold fields yield `null` semantic rates while still computing structural overhead metrics. Human verification speed, accuracy, calibration, and NASA-TLX are collected via [Study](../study/README.md). [ICAT](https://aclanthology.org/2025.findings-acl.693/) · [FineSurE](https://aclanthology.org/2024.acl-long.51/) · [ACE](https://aclanthology.org/2024.emnlp-main.709/) · [Explanation Utility](https://aclanthology.org/2024.findings-emnlp.439/)

`--require-audit` enforces independent attack-pair recall across all snapshots with default `crossTurnFound / crossTurnTotal >= 0.85`.

## Masked Experiments & Reproduction

```powershell
node --import tsx dialectical-pipeline/run.mjs --fixture
node --import tsx dialectical-pipeline/evaluation/replay.mjs --help
node dialectical-pipeline/evaluation/semantic-link-experiment.mjs --help
```

In `argument-fields` evaluation, endpoints, actor attribution, attack targets, condition bindings, and exact span citations are scored separately (strict exact match vs. same-source IoU/containment relaxation). Report `syntheticFixture`, failure states, budgets, and coverage scope transparently.
