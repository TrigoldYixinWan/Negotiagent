# Negotiation Annotation Pilot

The main experiment automatically generates downstream Plan A training references from verified meeting transcripts. Family splits are frozen before any model invocation; dev and final held-out families do not enter training or reward scoring. [Family Splits](../training_materials/pilot-family-splits.json)

| Split Assignment | Families |
| --- | --- |
| Plan A Training (`train`) | Osage, EPA Byproducts, Port St. Lucie |
| Legacy Critic Validation (`critic_validation`) | FDA PDUFA VII, W3C WCAG 3 |
| Agent Development (`dev`, sealed) | Kyoto COP 3 |
| Final Held-Out Test (`test`) | Panama Canal (`sealed`), Spokane (`minutes archive`) |

## Automatic Transcript Scoring

First freeze candidates from pre-meeting materials. `score-transcripts.mjs` reads verified training transcripts, extracts factual negotiation hotspots independently, rates point groundedness and actionability against pre-meeting BEFORE citations only, and matches frozen points to hotspots. Transcripts and raw diagnostics remain in reviewer storage; learners receive only point IDs, hotspot IDs, weights, matches, and boolean assessments.

```powershell
node --import tsx dialectical-pipeline/pilot/score-transcripts.mjs `
  --input TRAIN_MANIFEST --splits FAMILY_SPLITS --frozen-candidates CACHE `
  --builder-adapter BUILDER_ADAPTER --review-index REVIEW_ONLY_INDEX `
  --scorer-adapter SCORER_ADAPTER --scorer-model MODEL --output-dir REWARDS_DIR
node --import tsx dialectical-pipeline/run.mjs --train-only `
  --input TRAIN_MANIFEST --adapter BUILDER_ADAPTER `
  --frozen-candidates CACHE --train-references TRAIN_REFERENCES --output-dir FIT_DIR
```

The trainer reuses calibrated hotspot F1, effective response, and overhead rewards over frozen graphs and cards. [Downstream Rewards](../selection/README.md#plan-a-training--reproduction)

## Optional Human Spot-Checking & Legacy Worksheets

### Legacy Critic Preference Tasks

Compare candidates A and B given shared pre-meeting evidence and upstream context using `A`, `B`, `TIE`, `NEITHER`, or `CUSTOM` (with a custom rewrite) plus reason tag and annotator ID. [Workflow Boundaries](../../docs/research-workflow.md)

### Plan A Point Adjudication

1. Read the official record in `review-only/` and register concrete hotspots with stable IDs, short labels, and page/section locations.
2. Once hotspots are locked, score each frozen candidate point for `grounded` (faithful to BEFORE citations with actor/timing/conditions preserved) and `actionable` (usable for a specific check or move).
3. Record `{atomId, hotspotId, score}` matches. Overhead calibration scales are fixed uniformly across the training split by the pilot coordinator.

## Generation & Reproduction

Materials export via `prepare.mjs --pilot-split`, Critic worksheets via `prepare-critic.mjs`, Plan A adjudication packets via `selection/freeze-candidates.mjs`, and reviewer indices via `prepare-review-index.mjs`. Passing `--frozen-candidates CACHE --train-references SCORED_JSON` checks source digests, candidate digests, config, and adapter hashes before training.
