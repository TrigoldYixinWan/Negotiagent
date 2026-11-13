# Build note
| Rung | Feature | Acceptance command | Tier | Status |
|---|---|---|---|---|
| F0 | CLI to clearly labeled spine artifact | python run.py smoke --output runs/spine_smoke | MUST | passed |
| F1 | Typed contracts, configuration and generated data | python -m pytest tests/test_contracts.py tests/test_synthetic.py | MUST | passed (focused owner checks) |
| F2 | English prompts and backend adapters | python -m pytest tests/test_providers.py | MUST | passed, 34 tests |
| F3 | Complete document-to-graph execution | python run.py demo --output runs/demo | MUST | passed, synthetic only |
| F4 | Regression, adjustment registry, change tracking and docs | python -m pytest | MUST | passed, 190 tests |

## Run record
- Final accumulated suite: 190 passed in 46.12 seconds; final prompt-only related recheck: 35 passed in 13.77 seconds.
- Final demo: runs/release_demo, exit0; 18 nodes,64/64 real states correct,80 reported effects max error0,144 other gold effect records not reported.
- Adjustment registry covers52 paths; read-only max_order change planning executed; prompt/config/implementation snapshots saved per run.
- Graph script syntax: node --check exit0; no browser visual validation claimed.
- Final assumption review round2: no undeclared or stale rows identified, same-family/provisional; both round reports retained.
- F0: local CLI exited 0; runs/spine_smoke/spine_smoke.json explicitly says no semantic backend.
- F1: contract/config focused checks passed; synthetic parser/generator 8 checks passed.
- F2: 34 provider/prompt tests passed using local HTTP servers and synthetic delegation.
- F3: demo exited 0; two generated documents, 18 source nodes, 64/64 expected real responses correct, 80 measured effect records with max error 0. Other 144 expected effects are not measured; no full-effect coverage claim.
- Adversarial experiment/pipeline checks: 24 passed, including complete-family escalation and absent corners.
- Initial broad suite: 157 passed, one test used a disallowed list-valued override. Test corrected to the scalar override contract; focused 24 checks then passed. Final accumulated suite remains to run after integration.
- Live connectivity attempt with existing explicit app configuration: HTTP 401, no valid model completion. Do not infer live LLM accuracy from synthetic results.
## Deferred
- Natural-corpus quality and noninferiority experiments require independent human labels.
- PDF/OCR, automatic long-document chunking, generic multi-unit intervention compilation and large-scale active exploration are not implemented; current boundaries explicit in README.
## Blockers
- Existing live API credential was rejected with HTTP 401. Offline pipeline and local HTTP integration are unaffected; actual LLM quality remains unvalidated.
## Review assurance
Semantic review is same-family/provisional; mechanical test outcomes reported separately.

