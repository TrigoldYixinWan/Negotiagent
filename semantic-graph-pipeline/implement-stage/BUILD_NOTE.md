# Build note
| Rung | Feature | Acceptance command | Tier | Status |
|---|---|---|---|---|
| F0 | CLI to clearly labeled spine artifact | python run.py smoke --output runs/spine_smoke | MUST | pending |
| F1 | Typed contracts, configuration and generated data | python -m pytest tests/test_contracts.py tests/test_synthetic.py | MUST | pending |
| F2 | English prompts and backend adapters | python -m pytest tests/test_providers.py | MUST | pending |
| F3 | Complete document-to-graph execution | python run.py demo --output runs/demo | MUST | pending |
| F4 | Regression, adjustment registry, change tracking and docs | python -m pytest | MUST | pending |

## Run record
## Deferred
- Natural-corpus quality and noninferiority experiments require independent human labels.
## Blockers
None yet.
## Review assurance
Semantic review is same-family/provisional; mechanical test outcomes reported separately.

