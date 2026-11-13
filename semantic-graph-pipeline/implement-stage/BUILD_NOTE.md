# Build note
| Rung | Feature | Acceptance command | Tier | Status |
|---|---|---|---|---|
| F0 | CLI to clearly labeled spine artifact | python run.py smoke --output runs/spine_smoke | MUST | passed |
| F1 | Typed contracts, configuration and generated data | python -m pytest tests/test_contracts.py tests/test_synthetic.py | MUST | passed (focused owner checks) |
| F2 | English prompts and backend adapters | python -m pytest tests/test_providers.py | MUST | passed, 34 tests |
| F3 | Complete document-to-graph execution | python run.py demo --output runs/demo | MUST | passed, synthetic only |
| F4 | Regression, adjustment registry, change tracking and docs | python -m pytest | MUST | pending |

## Run record
- F0: local CLI exited 0; runs/spine_smoke/spine_smoke.json explicitly says no semantic backend.
- F1: contract/config focused checks passed; synthetic parser/generator 8 checks passed.
- F2: 34 provider/prompt tests passed using local HTTP servers and synthetic delegation.
- F3: demo exited 0; two generated documents, 18 source nodes, 64/64 expected real responses correct, 80 measured effect records with max error 0. Other 144 expected effects are not measured; no full-effect coverage claim.
- Adversarial experiment/pipeline checks: 24 passed, including complete-family escalation and absent corners.
- Initial broad suite: 157 passed, one test used a disallowed list-valued override. Test corrected to the scalar override contract; focused 24 checks then passed. Final accumulated suite remains to run after integration.
- Live connectivity attempt with existing explicit app configuration: HTTP 401, no valid model completion. Do not infer live LLM accuracy from synthetic results.
## Deferred
- Natural-corpus quality and noninferiority experiments require independent human labels.
## Blockers
- Existing live API credential was rejected with HTTP 401. Offline pipeline and local HTTP integration are unaffected; actual LLM quality remains unvalidated.
## Review assurance
Semantic review is same-family/provisional; mechanical test outcomes reported separately.

