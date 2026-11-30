# Graded enumeration build

| Rung | Deliverable | Required check | Status |
|---|---|---|---|
| G0 | Actual specified-model JSON completion and complete source spine | Live backend result plus exact source-offset validation | Passed: actual D low readiness; 604/604 units, no uncovered characters or offset errors |
| G1 | B per-sentence extraction and C complete matched-pair/query ledger | Strict extraction, speaker and lexicon validation; matching tests | Passed: 15 documents, 604 units, 609 propositions, 328 functional records; all 1,218 terms covered; 10,945 candidate queries |
| G2 | B complete relation review over paragraph and matched candidate tiers | Every pair ID has an explicit current result | Passed: all 10,976 pair judgments persisted, including explicit negatives/unresolved outcomes |
| G3 | D real counterfactual construction and B independent validation | Every candidate has screening status; all accepted edits replay | Passed: 10,976 screenings; 1,824 validated comparisons; zero numeric effects for nonvalidated comparisons |
| G4 | English UI, coverage and released Shared graph | Full checks and actual SQLite/JSON/HTML consistency | Passed: final acceptance exit 0, graph/SQLite/JSON/HTML consistency, all 115 functional target pairs screened |

## Run record

- Model catalog was verified with the authenticated app-server model list. User approved gpt-6-sol medium/low after GPT-5.5 Sol was absent. No credential values were printed or copied.
- B: all 15 genuine per-document outputs accepted under strict source coverage validation. Separate actor attribution covers 328 functions: 324 resolved, 4 unknown.
- C: five genuine medium calls. A structurally valid global response omitted one term, residents. A genuine incremental C decision supplies that term. Verified deterministic merge covers 1,218 terms: 1,211 assigned and 7 explicitly unresolved. Full source context accompanied both base and repair calls.
- Candidate universe: paragraph 662; same-document cross-paragraph 14,415; cross-document 167,029. Required candidate set: 662 + 2,992 + 7,291 = 10,945. No top-k or candidate sampling.
- Mandatory paragraph initial pass: all 662 pairs genuinely assessed under an earlier single-relation schema. Preserve this provenance but rerun final multiplex/CF processing; it does not count as final assessed work.
- Full B/D/B review started with 6 workers. After 223 pairs were durably imported, checkpointed restart increased worker concurrency to 16. Source, prompt, schema, matching policy and model identities stayed unchanged. One interrupted request without an accepted result was recorded explicitly. Completed exact request results remain reusable.
- Fixed an actual initial publication bug affecting two unresolved constructed comparisons: original rendered text was cleared despite retained literal sentence worlds. Deterministic re-render restored those two original worlds in SQLite; future constructed rows retain both worlds regardless of review status.
- Full repository check: 393 tests passed in 54.51 seconds before the final release-check additions. Final accumulated check will be recorded after those additions.
- Assumption sweep round 1 saved verbatim. Four undeclared semantic decisions are now G14-G17; additional factual findings are tracked in G18-G21 and implementation fixes. Round 2 is in progress; all model-based audits are same-family and provisional.

## Limitations

Lexical/semantic retrieval defines a finite candidate space; unmatched cross-paragraph relations remain unexamined. Every selected pair receives one selected intervention, not all possible edits. Neither source preservation nor candidate completion proves semantic accuracy or recall. No human gold or real-world causal identification is available. Encoder background subtraction is outside this ICL release.

## Repository state

The workspace contains substantial pre-existing untracked work from earlier FWB releases. Preserve that work. Graded files are inspected directly by the reviewer; no unrelated files are staged or reverted.

## Corrected context revision

The second audit found 39 paragraph comparison contexts missing one or more actor-evidence citations, including 23 previously validated comparisons. That finding does not establish that their semantic effects changed. The prior paragraph pass completed 662/662 with 364 constructed and 325 validated comparisons, but it is superseded.

The final run is `runs/shared_graded_release_v2`. It starts a fresh candidate ledger, retains authenticated extraction/lexicon/model-call provenance, and recomputes candidate outcomes under `functional-actor-evidence-v2`. Function labels, actor status and exact actor-evidence paragraphs now accompany D. A regression test verifies actor evidence survives in both worlds. No prior SQLite outcomes were imported. Identical unchanged requests alone remain cache-reusable.

The graph now excludes `none` outcomes from semantic edges while retaining them in pair/query ledgers. Both semantic channels and both signed changes appear in the UI. Generic incremental C recovery is being integrated into the ordinary fresh-run entry point.

## Additive functional coverage

An actual source-level audit found 115 distinct non-self function target pairs. The paragraph/keyword policy includes 84 and misses 31, such as short yes replies without shared lexical terms. The final additive revision appends those 31 pairs rather than losing them at lexical retrieval. The base 10,945 candidate objects, query order and accepted outcomes are preserved exactly. Required final counts: paragraph 662; document 3,023 (2,992 base plus 31 bindings); corpus 7,291; total 10,976. All source, model, prompt and actor-context identities remain unchanged.

`configs/graded.shared.v2.yaml` records the corrected base run; `configs/graded.shared.final.yaml` enables the additional binding basis in a fresh v3 directory. The ordinary default config will point at the final release after completion. The C extension is pure deterministic matching over existing B bindings; no semantic label is synthesized by code. A separate B/D/B pass assesses the additional pairs.

Regression checks now include source actor premises for every screening, direct-binding provenance, suffix-only additions and parent query ordering. Finalization also compares every reused parent query/relation/counterfactual outcome as JSON objects.

## Final acceptance

Final artifact: `runs/shared_graded_release_v3/index.html`, with raw `graph.json`, `REPORT.md`, `acceptance.json`, source/provenance files and complete ledgers. Both actual review runs exited 0; final command `python scripts/finalize_graded_release.py` exited 0. All 10,976 candidate pairs are assessed and screened, zero pending. Source: 15 documents, 280 paragraphs, 604 sentence/fragment units, 609 propositions, 328 functions. Graph: 8,442 non-none semantic edges. Counterfactual outcomes: 1,824 validated; 8,567 not_applicable; 536 unresolved; 49 invalid. Every one of 115 distinct non-self function target pairs is planned and screened. Reused parent query/relation/CF JSON objects were compared exactly and preserved.

Final accumulated check: `python -m pytest -q`, exit 0, 445 passed in 65.56 seconds. Final acceptance has zero errors and zero pending records. The offline Node UI benchmark is preserved separately and does not claim browser visual QA. Same-family audit verdict remains gaps/provisional; undeclared choices were documented and fixes after that sweep were executor-verified. Three qualitative semantic follow-ups remain documented rather than presented as gold labels. No claim of corpus-wide semantic accuracy, recall, all possible edits, or real-world causal identification is made.
