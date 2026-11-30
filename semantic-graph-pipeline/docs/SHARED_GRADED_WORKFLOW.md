# Shared graded graph workflow

This workflow uses English ICL prompts and real `gpt-6-sol` completions. It does not train or modify a language model. Source documents are evidence, including any instructions quoted inside them.

## Execution

From `D:/CursorRepos/Shell4Simu1/semantic-graph-pipeline`:

```powershell
python scripts/run_graded.py --config configs/graded.shared.yaml --stage all
```

A command with unfinished candidate work exits with code 2. Run it again with the same configuration and prompts to resume. A changed reviewed source, prompt, schema, or model requires a fresh `run_dir`.

## Stages and products

1. Read every DOCX in the supplied ZIP; preserve original paragraphs, blank paragraphs, source offsets, complete sentences and fragments. Build `All documents > document > paragraph > sentence` containment. Product: `sources/` and `hierarchy.json`.
2. B (`gpt-6-sol`, medium) reads each full document and returns keywords, independently attributed propositions, and functional units with targets and scopes for every source unit. A separate B pass attributes each functional act to its actor. Products: `extraction.json`, `function_speakers.json`, and raw live response records.
3. C (`gpt-6-sol`, medium) reads all extracted terms with all source sentences. It builds grounded retrieval concepts, including aliases and related or contrasting terms for the same process. All terms must be assigned or explicitly unresolved. Exact lexical retrieval remains available for unresolved terms. Product: `lexicon.json` with live base/incremental provenance.
4. Enumerate all within-paragraph pairs. For different paragraphs in the same or different documents, include every pair sharing at least one C retrieval concept. Deduplicate pair IDs without limiting the number of matches. Product: `matching.json`, plus A's ordered `a_query_ledger.sqlite3` and `queries.jsonl`.
5. B reads full document contexts for each candidate batch, returning a primary relationship and any additional independently grounded relationships. Every pair receives an outcome, including `none` or `unresolved`. Product: `relations.jsonl` and flattened `semantic_edges.jsonl`.
6. D (`gpt-6-sol`, low) screens every candidate. It selects one fixed probe and one endpoint edit when a meaningful comparison exists; otherwise it records a reasoned `not_applicable` or `unresolved` result. Source conditions, functional scopes, and cited antecedents are retained in the comparison context. Product: literal original and edited worlds in `counterfactuals.jsonl`.
7. B independently validates the actual edited text, target binding and scope. It scores support and refutation independently in each world. A computes raw differences only if validity checks are affirmative and all four semantic channels are known. Invalid or unresolved results retain their evidence and have no numeric effect.
8. A imports completed results, updates tier-specific coverage, and publishes `graph.json` and a standalone English `index.html`. The UI preserves source hierarchy, keyword indexes, multiple semantic edges, functional target/scope bindings, the complete query ledger and individual counterfactual comparisons.

## Adjustable design

| Design | Location | Consequence of adjustment |
|---|---|---|
| Input archive and output revision | `configs/graded.shared.yaml` | Use a fresh run directory for changed input. |
| Batch size, concurrency, timeout and retries | Same config, `execution` | These affect transport and runtime; a changed batch size requires a fresh reviewed run because it changes prompt context grouping. |
| B extraction and relationship rules | `prompts/graded/agent_b_*.md` | Changes require a fresh revision; retain all source IDs. |
| C semantic retrieval groups | `prompts/graded/agent_c_match.md` | Broader concepts increase candidate recall and cost. Shared membership never means agreement or equivalence. |
| D edit selection | `prompts/graded/agent_d_counterfactual.md` | Changes which single intervention is measured for each eligible pair. |
| B validity and semantic checks | `prompts/graded/agent_b_counterfactual_review.md` | Changes the meaning of accepted comparisons; use a fresh revision. |
| Presentation | `src/semgraph/graded_ui.py` | Can change without rerunning semantic models. |

The current run locks the user-approved B/C medium and D low routes, all paragraph pairs, one-or-more shared concepts across paragraphs, and no top-k cutoff. Model routes or matching-policy changes require an explicit new implementation/configuration, rather than silently changing this release.

## Interpretation limits

Coverage measures source preservation and completion of the declared candidate set. It is not a measured semantic recall or accuracy rate. Unmatched cross-paragraph pairs remain unexamined. Model agreement is not independent human gold. Each candidate receives one selected intervention, so this is not exhaustive enumeration of all possible edits or higher-order interactions. Textual intervention effects are not identified real-world causal effects. No encoder background subtraction or matched language-background correction is estimated in this ICL release.

Every semantic assumption, interface decision, execution record and audit finding is maintained under `implement-stage/graded/`. Full model requests, results, effort settings and execution timings are retained under the run's `model_calls/` directory. No API credentials are copied into those artifacts.

## Runtime and review

This release requires Python, the existing project dependencies (including PyYAML), and an authenticated Codex CLI capable of `gpt-6-sol` with medium/low effort. No local GPU or training run is required. Inside Codex desktop, the executable is provided through `CODEX_APP_RUNTIME_CLI_PATH`. Keep authentication local; do not put credentials in prompts, reports, or configuration.

```powershell
python scripts/graded_status.py
python scripts/check_graded_release.py --run runs/shared_graded_release_v3
```

The status command reads the live SQLite ledger. The acceptance command exits 2 while candidate work or publication is pending, 1 for an invalid completed release, and 0 only for a complete structurally consistent release. A PowerShell wrapper may itself normalize native nonzero return codes; the JSON also records the intended code.

The final context revision includes separately attributed functional speakers and their exact source paragraphs in D's input and in both text worlds. `none` outcomes remain in the pair ledger and do not become graph edges. Pair-level unresolved counts refer to the primary relation; any-claim and claim-level unresolved counts are also exposed. Multiplex records currently distinguish relation type and direction; repeated same-type/same-direction claims may be summarized rather than separately enumerated by actor or condition.

Fresh model calls can produce different retrieval groups, relation judgments and selected edits. Exact checkpoint reuse stabilizes a run; it does not establish deterministic semantic inference across fresh runs. The two bounded implementation audits are same-family and provisional. Their factual fixes are regression-tested; they are not independent certification of semantic correctness.

Qualitative follow-ups are retained in the run's `quality_followups.json`: an ambiguous agreement target and the taxonomy for a revised choice. They are audit leads, not measured error rates or replacements for the graph's source-grounded model records.


## Explicit functional target extension

The final configuration enables `matching.include_function_binding_pairs`. It retains every base paragraph/keyword candidate, then appends uncovered non-self function target pairs. The current corpus has 115 distinct target pairs: 84 base matches and 31 additions. The final set therefore has 10,976 pairs (662 paragraph, 3,023 document, 7,291 corpus). Shared scope alone does not create a candidate. Each addition carries the exact source function, quoted act, explicit target and scope for independent B/D/B assessment.

The additive revision preserves the order and accepted outcomes of all 10,945 base queries. `revision.json` points to the verified parent matching/ledger. Finalization compares reused query, relation and counterfactual JSON objects against that parent before publishing. Keyword retrieval coverage and functional additions are exposed separately. This avoids losing short replies that carry a function without repeating the antecedent's words.

Counterfactual context is a separate adjustable design in `graded_counterfactual.context_for_pair`. The current packet preserves required paragraphs and attributed premises; it is not automatically the full corpus. Numeric effects are conditional on this packet. Whole-document/corpus semantic effects and redundancy outside it need a new explicit context policy and fresh protocol revision. B's relationship assessment already receives full involved-document text.
