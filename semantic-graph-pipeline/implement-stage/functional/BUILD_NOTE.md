# Functional integration build

| Rung | Feature | Acceptance command | Tier | Status |
|---|---|---|---|---|
| F0 | Existing source-to-graph spine and same-archive source check | `python -m pytest -q` | MUST | passed |
| F1 | Functional records, scoped review queues, protection and config | `python -m pytest -q tests/test_functional.py` | MUST | passed |
| F2 | Actual text edits, validity, fixed probes and mixed interactions | `python -m pytest -q tests/test_functional_counterfactual.py` | MUST | passed |
| F3 | Graph UI function bindings, scopes, filters and comparison | `python -m pytest -q tests/test_functional_ui.py` | MUST | passed (offline DOM) |
| F4 | Same FWB archive demo and regression validation | `python scripts/run_functional.py demo --zip C:/Users/crinw/Downloads/FWB-20260928T141405Z-1-001.zip --baseline runs/fwb_purified_release --output runs/fwb_functional_release_v2` | MUST | passed |

## Run record

Planning: default balanced effort, five rungs; no user permission needed. Preserve existing working-tree changes and old runs. Semantic review of this research pilot remains provisional.

F0: 324 baseline tests passed in 56.67 seconds; original archive exists.
F1: 37 functional/purification tests passed. Exact spans, unresolved bindings, multi-function targets, protection overrides and local source scopes verified with synthetic contract fixtures.
F2: 40 functional/counterfactual/integration tests passed; 35 functional/counterfactual/legacy UI tests passed after adding the view hooks. No unchanged text is scored as a new edit; missing/invalid corners stay null; no matched background was invented.
F3: 56 targeted functional/purification/UI checks passed after the two-round review fixes. Actual released graph passed offline DOM checks for the acceptance graph, unresolved filter, contextual effect labels, original/edit/diagnostic labels and invalid-scope visibility. Browser automation denied local file protocol, so no visual-browser pass is claimed.
F4: same archive rebuilt successfully at `runs/fwb_functional_release_v2`; 357 full regression tests passed in 57.45 seconds. All source sentences and historical world texts/effects were unchanged. `release_acceptance.json` and `ui_functional_validation.json` record executable checks. `plan-change` on the delivered settings reports no differences.

Delivered: 68 selected functional records (67 resolved, 1 unresolved), 326 target bindings including source qualifications; 12 condition/commitment source sentences and 39 protected source/target sentences, none annotation-only before or after. New cohort: 25 versions, 6 unchanged originals, 19 actual edits (16 valid, 1 deliberately invalid, 2 unbound diagnostics). 34 raw channel effects identified, 2 unidentifiable, no residual estimates. These are assistant review imports, not independent gold, API completions, or generation accuracy.

Two fresh-agent sweeps: round 1 found three undeclared semantic assumptions and concrete defects; round 2 found zero additional undeclared semantic assumptions but two remaining retrieval/UI defects. Those were fixed and verified by executor tests after round 2. The review remains same-family/provisional; no independent acquittal is claimed. Full reports are in `SWEEP_ROUND_1.json`, `SWEEP_ROUND_2.json`, and `SILENT_ASSUMPTION_SWEEP.json`.

No commits were created: the working tree already contained substantial untracked hierarchy implementation; preserving that state avoids capturing unrelated previous work. All feature edits remain reviewable in the workspace.

## Deferred

Independent human adjudication, cross-family validation and large-scale benchmark performance. No claim of model training or identified real-world causality.

## Blockers

No code-execution blocker remains. Visual browser acceptance is unavailable under the tool's local-file restriction. Native Codex artifact opening was requested and queued; this is not evidence of visual rendering.
