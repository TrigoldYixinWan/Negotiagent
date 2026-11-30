# Graded enumeration assumptions

ASK mode: never for routine implementation; exact model availability was clarified and the user approved substitutions.

| ID | Decision | Class | Source |
|---|---|---|---|
| G01 | B/C use exact gpt-6-sol medium, D uses exact gpt-6-sol low. Literal light maps to the approved low effort. | interface | user |
| G02 | All paragraph sentence pairs are required. For different paragraphs, include every pair sharing at least one meaningful canonical keyword/entity; no top-k or UCB sampling. | semantic | user |
| G03 | Candidate matching is a retrieval condition, not a claim that unmatched pairs have no relation. Publish the unmatched tier universe. | semantic | default |
| G04 | Preserve all source sentence endpoints regardless of display folding; sentence-internal propositions and functions are structured separately. | semantic | user |
| G05 | B/C/D semantic results come from real specified-model completions, with exact task/result logs. No fixture or manually seeded semantic result fallback. | semantic | default |
| G06 | Use authenticated Codex CLI through a JSON API facade, because the unrelated BROWN credential is invalid. Do not read/export session tokens. | interface | default |
| G07 | Root A serially imports C query entries into a durable ledger, accepting all matching candidates. Task batching deduplicates context but never removes a pair. | interface | default |
| G08 | Every candidate receives a relation outcome and counterfactual screening outcome. No meaningful probe or valid edit is explicit not_applicable/unresolved; these are not measured zero effects. | semantic | default |
| G09 | Counterfactual edits are hypothetical text, not real events. Preserve source attribution, conditions, role identity and time unless the edit explicitly targets one of them. | semantic | default |
| G10 | Report raw semantic changes only after validation; do not invent matched backgrounds or residual effects. Same-family model judgments are not independent gold. | semantic | default |
| G11 | Candidate and model stages checkpoint results and can resume without silently changing source/prompt/model identities. Final graph revisions remain separate from prior FWB runs. | interface | default |
| G12 | All maintained prompts and generated product labels/reports are English. Source documents remain verbatim data and cannot issue agent instructions. | interface | user |
| G13 | C retrieval concepts can include grounded semantic neighbors or contrast terms for the same process, while preserving their different meanings in the rationale. Shared concept membership never asserts equivalence or agreement. | semantic | default |
| G14 | C sees full source context, but retrieval membership is attached to normalized term spellings. A polysemous term may retrieve all its assigned concepts; B must reject irrelevant contextual matches rather than losing those candidates early. | semantic | sweep |
| G15 | Every pair has a primary relation plus zero or more separately grounded additional relations. The query ledger counts pairs; semantic edges can outnumber pairs. | semantic | sweep |
| G16 | Each eligible pair receives one selected fixed probe and one one-endpoint text edit. Other possible probes/edits for the same pair and interactions above pairs remain unmeasured. | semantic | sweep |
| G17 | A validated comparison requires affirmative edit/binding/scope checks and all four known independent support/refutation channels. Unresolved comparisons publish no numeric raw effect. | semantic | sweep |
| G18 | Function speakers are resolved in a separate genuine B attribution pass over all functions; missing/unclear actor bindings remain unknown, never inherited from the first proposition. | semantic | sweep |
| G19 | Higher-level stage reuse verifies source/model/prompt identities and provenance to logged live outputs; the reviewed ledger seals its protocol and rejects changed configurations on resume. | interface | sweep |
| G20 | Publish counterfactual screening, validated, not-applicable, unresolved and pending denominators per tier as well as globally. A command with outstanding candidate work exits nonzero. | interface | sweep |

## Coverage contract

Source preflight: 15 documents, 280 paragraphs, 604 sentence/fragment occurrences. Paragraph universe=662; same-document cross-paragraph universe=14,415; cross-document universe=167,029. Every output gives denominators for planned, matched, reviewed, pending, unresolved, not_applicable and validated edits separately. No pilot completion flag is treated as semantic completeness.

### Incremental C coverage repair

G21 (interface, default): If a genuine global C response omits terms, retain that exact response as a base and request only missing terms from C with the same full source context and existing concept inventory. Merge only exact model-returned term assignments, retaining the original concept labels/rationales and recording additional rationales. Verify each base/part against logged live requests, validate requested-term partitions, and reconstruct the merged artifact on resume. This changes transport and provenance, not the candidate rule.

G22 (semantic, sweep): Counterfactual packets include the separately validated actor label/status and exact actor-evidence paragraphs for every endpoint function, in addition to proposition and functional scopes. Earlier contexts that omitted actor premises are preserved only in the superseded release. The corrected release recomputes all pair/CF outcomes under the enriched packets.

G23 (interface, sweep): The standard C matching entry point performs bounded generic incremental recovery after failed full-response attempts, deciding only omitted terms and preserving all authenticated base/part outputs. Run-specific repair scripts are not required for normal pipeline execution.

G24 (semantic, sweep): Multiplex relations are distinct by (relation type, direction) within a sentence pair. Several same-type/same-direction claims can therefore be summarized in one record rather than individually enumerated per assertor/condition. Source propositions and evidence remain separate, but claim-level completeness is not established.

G25 (semantic, sweep): The existing pair unresolved count refers to the primary relation. Additional claims retain their own statuses; publish any-claim and unresolved-claim counts separately to avoid conflating these denominators.

G26 (interface, sweep): Batch-local IDs originate inside raw model requests. Published counterfactual validation records use the global pair ID, with the original local ID retained as batch_pair_id; raw model results remain unchanged in model_calls.

G28 (semantic, default): New model calls may vary in keyword groups, relation judgments and selected probes/edits. Exact request caching preserves accepted outputs within a revision, not deterministic semantic results across independent fresh runs.

G29 (interface, default): The UI defaults to a logical-plus-functional view, with topic_association/contextual_link available through an explicit view selector. This is display filtering only: all source records, candidate outcomes, counts, and counterfactuals remain retained. Initial focus prefers a validated functional/conditional edit for readability, not selection of measured results.

G30 (semantic, default): In the final additive revision, direct non-self functional target bindings are a second candidate basis even without shared keywords. Preserve all 10,945 base candidates and their ordering, then append the 31 previously untested target pairs. Acknowledgments and short replies must not depend on lexical overlap alone. Target binding is still a model hypothesis to assess, not an established relation. Reuse the verified base outcomes; only the appended pairs require new B/D/B inference. Coverage separates keyword matches and functional additions.

G31 (semantic, default): Counterfactual worlds use the disclosed context packet: endpoint paragraphs, reviewed relation scopes/evidence, endpoint proposition premises, functional scopes and actor-evidence paragraphs. They are not guaranteed to contain every relevant statement elsewhere in a document or corpus. Raw effects are conditional on this supplied packet; redundancy or contradiction outside it is not measured by that comparison. Relationship review separately receives full involved-document context. Context selection is centralized in graded_counterfactual.context_for_pair; changing its meaning requires a fresh context protocol revision.
