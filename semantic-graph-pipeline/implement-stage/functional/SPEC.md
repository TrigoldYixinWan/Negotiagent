# Functional utterance integration

Target: add source-grounded functional acts, target bindings and scopes to the existing hierarchical pipeline; demonstrate protection and valid text counterfactuals on the same FWB archive. Keep maintained prompts in English.

Input: `C:/Users/crinw/Downloads/FWB-20260928T141405Z-1-001.zip`; baseline `runs/fwb_purified_release` (17 documents, 419 sentence occurrences).

Outputs: immutable `runs/fwb_functional_release/index.html` and graph; versioned functional records, review queues, scoped counterfactual texts/reviews/effects; baseline comparison; configurable functional profile and documentation.

Success: `python -m pytest -q`; `python scripts/run_functional.py demo --zip <archive> --baseline runs/fwb_purified_release --output runs/fwb_functional_release`.

Base commit: `864bbd8b2d5fff45a4e840e29764cfcbf2b1ed15`. The baseline working tree includes substantial pre-existing untracked implementation. Do not stage or commit those unrelated changes. The audit receives explicit changed paths and working-tree files, not a misleading HEAD-only diff.

Scope: preserve source IDs and legacy measurements; new functional judgments are assistant-reviewed same-family pilot annotations, not independent human gold or successful external API calls. Do not train or modify model weights.

Final delivery path after bounded review fixes: `runs/fwb_functional_release_v2/index.html`. Earlier staging/release directories are preserved for provenance and are superseded.
