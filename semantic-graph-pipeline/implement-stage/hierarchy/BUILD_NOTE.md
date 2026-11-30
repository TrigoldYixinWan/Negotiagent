# Build ladder

| Rung | Feature | Acceptance | Status |
|---|---|---|---|
| F0 | Source-to-hierarchy spine | Original ZIP → `runs/fwb_hierarchical_v1/manifest.json` | passed |
| F1 | Boundary/coverage and overlapping topic indices | 321 raw XML paragraphs,419 units,zero coverage/offset errors | passed |
| F2 | Budgeted exploration with feedback and fair structural controls | 36 observed policy reviews,3 scopes,pending caps;32 explorer tests | passed; no policy-superiority claim |
| F3 | Actual-text review contracts, counterfactual effects and traversal | 44 separate-role current reviews,88 checked effects;57 identified,31 unknown | passed for declared pilot; unknowns retained |
| F4 | UI, same-ZIP demo, feedback corrections and audit | `python -m pytest -q`:282 passed; real-data embedded JS syntax and queue offsets verified | passed; no browser interaction test |

## Run record

- F0 ran before features:17 docs,296 extracted nonempty paragraphs,419 units; no semantic scores assumed.
- Exact XML audit found trimmed whitespace and25 omitted empty paragraphs. New ingestion now preserves321 paragraph texts,419 identical sentence texts/IDs, exact raw offsets. Prior completed run left unchanged.
- Actual relation review batches:12+12+20=44; last20 include12 policy pairs and8 separately labeled query pairs. All endpoint quotes validated.
- Reviewer feedback corrected source context, document-balanced anchors, delayed-feedback allocation, source-span links, OOV routing, current actor headers, explicit payment/directness/recipient scope, fixed timing target and shared-large-scale-program stipulation.
- Initial combined-role judgments are archived. Final cohort uses separate semantic-only and edit-only reviewers; changed timing scope received16 fresh semantic and16 fresh validity reviews. No old formula labels reused.
- Current graph: `runs/fwb_hierarchical_final/index.html`, `graph.json`, `manifest_final.json`, `validation.json`, `world_replay_validation.json`.53,196 non-whitespace source chars preserved;44 world plans replay exactly.
- Existing live API check on2026-11-14 returned401;0 successful external completions. Current assistant ICL import is explicitly labeled; no fallback to synthetic or DNF scoring.
- Full test suite:282 passed in46.90s. Node `--check` passed on JS from actual final1.2MB HTML;44/44 run-relative prompt paths and current offsets verified;6 prompts ASCII English.
- Matched36-pair random/static/bandit controls report structural coverage only. No baseline semantic labels/no policy superiority established.
- Initial same-family audit recorded9 undeclared semantic choices and7 concrete defects. Ledger expanded H15–H27; numerical recheck independently reproduced88 effects and321 XML paragraphs. Remaining target/trace/lifecycle findings were corrected and executor-tested; no independent all-clear claimed.
- Working tree retained for review rather than committing pre-existing untracked FWB work together with this change.

## Deferred

Neural SaT parsing backend; trained multistep RL; exhaustive pair/high-order semantic evaluation; real-world causal identification; full external-API semantic campaign if credentials remain unavailable.

## Blockers

No blocker to the local reviewed pilot. Unattended external-model execution remains unavailable under the current401 credential response. Real-world causal identification, global semantic quality and trained multi-step RL remain outside achieved scope.
