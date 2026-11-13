# Assumption ledger
<!-- ASK mode: never -->
| ID | Unspecified choice | Chosen | Class | Source |
|---|---|---|---|---|
| A-001 | Integration with existing app | Separate Python project and CLI; no app changes | interface | default |
| A-002 | Meaning of successful simple-data test | Separate restricted-grammar synthetic correctness, HTTP adapter integration, and any live LLM result; no natural-language accuracy claim from fixtures | semantic | default |
| A-003 | Evidence semantics | Independent support/refutation, no contradiction explosion, missing evidence differs from explicit negation; unresolved never becomes zero | semantic | default |
| A-004 | Initial inputs and editing | TXT/Markdown; source-grounded units; exact validated hide/replacement; unsupported or overlapping ambiguous edits are unresolved | semantic | default |
| A-005 | Baseline and effect definition | Local anchored finite differences on fixed probe/context/operation, raw/background/residual retained; no Shapley or full-document completeness claim | semantic | default |
| A-006 | Background definition | Fixed matched local entity-binding controls proposed before scoring; common masks; global rename is invariance, not null | semantic | default |
| A-007 | Model and review choice | Frozen pluggable OpenAI-compatible backend plus explicitly synthetic rule backend; blind two-judge protocol; escalation remeasures whole family | semantic | default |
| A-008 | Configuration boundary | Typed YAML plus versioned English prompt directory, central design registry and dependency-aware change planner | interface | default |
| A-009 | Candidate and cost limits | Bounded candidate order/world/call budgets; retain all source nodes and explicitly report unmeasured families | semantic | default |
| A-010 | Evaluation | Independent generated expected labels/effects kept outside provider inputs; no automatic noninferiority claim | semantic | default |
| A-011 | Credential handling | Use operator environment or explicit env file; never persist keys in outputs, provenance, config snapshots or logs | interface | default |
| A-012 | Prompt language | All maintained pipeline instructions and few-shot prompt text English; source documents may use other languages | interface | user |
| A-013 | Quality comparison | No silently accepted performance degradation; configurable gates and unresolved queues, no promise before evaluation | semantic | user |
| A-014 | Live-test scale | Start with small existing-credential HTTP check, then bounded minimal document; no large paid campaign | interface | default |
| A-015 | Small-world sampling | Score complete table when it fits the configured distinct-world cap; otherwise keep only complete candidate families, with explicit uncovered families | semantic | default |
| A-016 | Reviewer independence in local/live smoke | Fixture judges are deterministic copies; existing live model may be reused for two blind requests, labeled same-model rather than independent-family evidence | semantic | default |
| A-017 | Graph export | Bipartite JSON with source/probe/factor nodes, overlapping membership and raw/background/residual channels; HTML is an inspection view, not a truth validator | interface | default |
| A-018 | Unassigned input units | Units omitted from probe edit/withhold lists remain fixed; no source text is silently removed, but unparsed evidence prevents complete negative judgments | semantic | default |
| A-019 | Cooccurrence baseline | Segment-level normalized lexical token-pair counts, configurable case/minimum token length; tokenizer is a replaceable module, not semantic truth | semantic | default |
| A-020 | Restricted proof checking | Only three explicit permission/prohibition target pairs with fully parseable English evidence receive rule checks; disagreement yields unknown, unsupported targets receive ID/contract checks only | semantic | sweep |
| A-021 | Shared edit groups | Multi-unit edit groups require an upstream merged intervention unit; reject independent masking rather than split a declared inseparable group | semantic | sweep |
| A-022 | Background semantic acceptance | Review full original-to-control replacements before masks; failure stops the background protocol; lexical raw/control counts both use full documents regardless of probe withholding | semantic | sweep |
| A-023 | Protocol identity | Includes model settings, prompt/schema, reviewer and quality policy; unresolved probe contracts cannot produce accepted numeric responses | interface | sweep |
| A-024 | Partial independent channels | Preserve agreed positive witnesses when opposing channel alone is unknown; the default require_complete_evidence gate separately blocks ALL numeric responses if extraction coverage is incomplete, while absence always requires complete judgment coverage | semantic | sweep |
| A-025 | Escalation provenance/evaluation | Export final family proof paths with family/protocol IDs; canonical response evaluation covers base blind protocol only, final effect evaluation uses actual per-family protocol | semantic | sweep |
| A-026 | Execution-mode reporting | Mode reflects all actually used providers, including escalation; live escalation plus fixture base is mixed, not synthetic-only | interface | sweep |
| A-027 | Evaluation immutability | evaluate prints a read-only report by default; optional output must be a new path and never silently replace the baseline evaluation | interface | sweep |
| A-028 | Context resource limit | max_input_chars guards original text and full maintained prompt plus serialized stage input; oversize tasks fail explicitly rather than truncate | interface | sweep |
| A-029 | Unparsed source retention | Source spans omitted by extraction become noneditable unresolved nodes; preserve raw text without inflating the measured extraction-coverage gate | semantic | default |

## Notes
- A-002: synthetic backend is a supported demonstration adapter, not a disguised real LLM. Every artifact records execution mode.
- A-005/A-009: budget exhaustion preserves coverage records and never fills missing corners with zero.
- A-007: agreement is not ground truth. Within-family scorer protocols and demonstration sets remain fixed.
- A-008: prompt/config revisions trigger new runs and cache keys; existing run artifacts are immutable.

