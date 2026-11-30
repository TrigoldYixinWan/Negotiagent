# 02 Subgraph Selection & Policy Training

This module selects a verifiable subset of evidence bundles from a frozen dialectical graph. Downstream cards receive the chosen bundles and required citations. Training updates only numerical policy weights or versioned selection skills; underlying graphs and pre-frozen references remain immutable. Core implementations live in [subgraph-selector.mjs](subgraph-selector.mjs), [train-subgraph-policy.mjs](train-subgraph-policy.mjs), and [skill-evolution.ts](skill-evolution.ts).

## From Candidate Bundles to Anonymized Control Views

`createSubgraphControlView(input, verifyAnchor)` verifies `snapshotId`, `familyId`, `asOfTurn`, budgets, and source closures for every bundle, recording blocking reasons whenever an item fails span or closure checks. Items in `open_dependency` mode must still satisfy exact provenance closures.

`subgraph-control-1` assigns local aliases (`bundleIdByAlias`, `topicIdByAlias`) to shield text and case identity from Plan C / policy learners. Calling pipelines can invoke `prepareDialecticalBundles` directly:

```js
import { prepareDialecticalBundles } from './dialectical-pipeline/pipeline.mjs';
import { selectSubgraphs } from './dialectical-pipeline/selection/subgraph-selector.mjs';

const budgets = { maxCards: 3, maxSources: 6, maxBriefBytes: 2500 };
const { view, bundleIdByAlias } = await prepareDialecticalBundles(graph, { query, budgets });
const selection = selectSubgraphs(view, { plan: 'B' });
const selectedBundleIds = selection.bundleIds.map((alias) => bundleIdByAlias[alias]);
```

| Budget | Enforcement |
| --- | --- |
| `maxCards` | Maximum number of selected cards. |
| `maxSources` | Distinct union of cited sources across selected bundles. |
| `maxBriefBytes` | UTF-8 byte cap on serialized card text array (including JSON delimiters; empty array = 2 bytes). |
| `maxExpansions` | Maximum frontier `EXPAND` steps from seeds (default `4`). |

## Structural Utility & Three Selection Plans

Structural utility evaluates per-topic maximum hotspot salience and action closure divided across multi-topic bundles, normalized by `maxCards`, minus standardized repetition, ambiguity, hop, and byte penalties (`alpha * hotspotSalience + beta * actionClosure - gamma * cognitiveOverhead`).

| Plan | Decision Mechanism | Intended Use |
| --- | --- | --- |
| Plan A · Decoupled Value Policy (`L2S`) | Computes 15-D action-decoupled linear logits (`subgraph-value-1`) over admitted `EXPAND`, `SELECT`, and `STOP` actions, decoded via greedy or value-calibrated beam search (`decoding: 'beam'`). Trained with Learning-to-Search (AggreVaTe marginal lookahead value regression + regret-weighted pairwise ranking), retaining `algorithm: 'reinforce'` as a baseline. | Supervised training on held-in families; saves 15 weights, feature names, and train split records. |
| Plan B · PCST Coverage | Grows connected subgraphs from positive-utility roots while charging edge (`0.01`) and non-terminal bridge (`0.04`) costs under connectivity caps. | Training-free baseline and fallback. |
| Plan C · Skill-Guided Selection | Feeds structural rows and redacted topic summaries to a frozen text skill enforcing exact replay reachability, closure, and budget gates. | Rule reflection, dev validation, and skill deployment. |

[SubgraphRAG](https://arxiv.org/abs/2410.20724) · [G-Retriever](https://proceedings.neurips.cc/paper_files/paper/2024/hash/efaf1c9726648c8ba363a5c927440529-Abstract-Conference.html) · [AggreVaTe](https://arxiv.org/abs/1406.5370) · [GEPA](https://arxiv.org/abs/2507.19457)

`selectSubgraphs(view, options)` returns `{snapshotId, plan, bundleIds, trace, stopReason, utility, costs}`.

## Plan A Training & Reproduction

Setting `config.selector.plan = 'A'` trains on `train` families using independent downstream references (`run.mjs` falls back to Plan B if no training rewards are supplied). Freeze candidates first via:

```powershell
node --import tsx dialectical-pipeline/selection/freeze-candidates.mjs --input MANIFEST_JSON --adapter MODEL_ADAPTER --output-dir NEW_DIR --split train --workers 3
```

Automated training references are scored with `pilot/score-transcripts.mjs` ([Pilot README](../pilot/README.md)). `downstreamUtilityScore` computes `1.5 * budgetF1 + 0.5 * (faithfulness + actionability) - calibratedOverhead`, where `budgetF1` caps hotspot recall by achievable card capacity `k = min(hotspots.length, max(1, maxCards))` and overhead uses `budgetCalibrationFloor(budgets)` floors `(maxBriefBytes, max(4, 2 * maxCards), max(4, maxSources))`. Candidate preparation bridges sparse cosine neighbors (`> 0.08`) and same-document adjacent passages, selects dual-channel query/substantive seeds, and keeps bare zero-condition `support` edges in graph adjacency by default (`includeBareSupportCards = false`). [Downstream Utility](downstream-utility.mjs)

After training, empty-state `emptyStopBias` is calibrated on train views (retaining `0` on ties or when uncalibrated greedy already avoids empty collapse). Standalone numerical training runs via:

```powershell
node dialectical-pipeline/selection/train-subgraph-policy.mjs --input TRAIN_VIEWS_JSON --output POLICY_FILE
```

The 15-D feature vector `subgraph-value-1` covers `SELECT` indices `0..6` (`selectBias`, `dHotspotCoverage`, `dMeanAction`, `dMeanCertainty`, `dRepeatedTopics`, `dDocumentHops`, `dBriefBytes`), `EXPAND` indices `7..11` (`expandBias`, `expandLookaheadGain`, `expandSourceHotspot`, `expandProximity`, `expandNovelty`), and `STOP` indices `12..14` (`stopBias`, `stopHasPicked`, `stopProgress = picked.length / maxCards`). Use `lofo-and-search-audit.mjs` for 3-fold LOFO CV and `evaluate-extraction-coverage.mjs` for Stage 1 Pareto sweeps + Stage 2 coverage benchmarks.

## Plan C Skill Evolution & Deployment

```powershell
node --import tsx dialectical-pipeline/selection/evolve-selection-skill.mjs --input MANIFEST_JSON --adapter MODEL_ADAPTER --train-references TRAIN_REFERENCE_JSON --dev-references DEV_REFERENCE_JSON --output SKILL_JSON
```

Skills require `deidentificationReviewed: true` topic summaries, emit valid `SELECT` / `STOP` sequences under `scriptedPolicy` or full step validation, and fallback to Plan B only if `selector.fallbackToPlanB: true` is explicitly configured.

## Regression Verification

```powershell
node --import tsx dialectical-pipeline/run.mjs --fixture
node --import tsx --test tests/subgraph-selector.test.mjs
```

Python reference diagnostics remain available in [graph_policy.py](../../semantic-graph-pipeline/src/semgraph/graph_policy.py).
