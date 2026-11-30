# Graded enumeration and persistent multi-agent graph

Input: C:/Users/crinw/Downloads/Shared-20261116T064516Z-1-001.zip.
Target: parse every sentence; review every within-paragraph pair; enumerate every same-document/cross-document pair matched by meaningful shared or semantically related keywords. Process all resulting query entries, with actual relationship judgments and counterfactual screening rather than a few preset experiments.

Roles: A=current main chat (prompts, graph revisions, query plans); B=gpt-6-sol medium (user-approved replacement, keyword/proposition/function extraction and logical relations); C=gpt-6-sol medium (user-approved replacement, concept aliases, exhaustive matching and query ledger); D=gpt-6-sol low (actual CLI-backed API facade for fast counterfactual construction). All prompts, schemas, generated labels, reports and UI text are English.

Output: runs/shared_graded_release_v3 (additive functional-target revision of the corrected actor-context v2; earlier runs preserved) with hierarchy, extraction, concept lexicon, per-pair query/relation/counterfactual ledgers, real execution logs, coverage by tier, graph.json and standalone index.html.

Base commit: 864bbd8b2d5fff45a4e840e29764cfcbf2b1ed15. Existing untracked hierarchy/functional work predates this request and is preserved.

Acceptance: full paragraph universe accounted for; all filtered candidates reviewed or explicitly unresolved; current source spans and generated edits replay; coverage separates unexamined space; regression tests pass. No statement of global semantic completeness.
