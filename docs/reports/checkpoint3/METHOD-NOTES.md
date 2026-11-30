# Method definitions and implementation audit

This companion records details omitted from the three-page report for space.
It audits the existing design; it does not report a training experiment or add
an RL implementation. All delivery/guarantee examples below are invented.

## Sources checked

Repository-relative paths; these are evidence for the audit, not dependencies
required to compile the report:

- `docs/skills/graph-evidence-planner/references/rl-training-workflow.md`, especially Sections 1–8 and 10–11.
- `docs/skills/graph-evidence-planner/SKILL.md`, rules R01–R06 and feedback/revision.
- `semantic-graph-pipeline/src/semgraph/graph_policy.py`, `execute_diagnostic`, nested `bundle`, candidate selection, and plan emission.
- `semantic-graph-pipeline/src/semgraph/control_view.py`, `Node`, `Function`, `Relation`, `Task`, and projection costs.
- Existing report sources and their rendered PDF.

The project Skill file is the object being documented, not a new instruction to
run its diagnostic. No real graph text, transcript, new model call, training run,
or empirical calibration is needed or performed for this editorial revision.

## What is established, and what is still proposed?

| Question | Definition supported by the sources | Implementation boundary |
|---|---|---|
| What is in `C_j`? | Bundle candidate records: anchor, source/context closure, functions/relations, intent/template, status, reasons, and costs. They are not seed nodes or a list of graph-walking actions. | The diagnostic builds such records. The pool can retain blocked candidates for diagnosis; only feasible candidates enter the action mask. Extracting this into an interactive RL environment remains proposed. |
| What does `b_t` count? | In the report, remaining resource budgets; the episode table displays only its source-unit component. `K` separately caps displayed cards. | Current code has `source_budget`, `character_budget`, and `max_plans`. The proposed final-text budget is not yet the same quantity as `character_budget`; see below. |
| How are shared sources charged? | Charge the union of source-unit references, not the sum of bundle sizes. | Implemented in diagnostic selection via `proposed = used | set(candidate['source_refs'])`. |
| What does closure include? | Required source/context units and the anchor's target, condition, scope, and evidence references, recursively following source functions. | Implemented conservatively. Hard evidence failures block selection; unresolved bindings may permit only a verification intent. |
| Bundle → card → point? | v1 design caches one card per complete selected bundle, then assembles the brief. The evaluator splits independently assessable anticipations into atomic points and removes exact duplicate points. | Card generation, point extraction, and semantic scoring are proposed. One card can yield several points; counts are not interchangeable. |
| When can STOP be chosen? | The later RL design explicitly allows STOP at any decision, including the start. Card cap or no feasible SELECT also terminates the episode. | The existing diagnostic is a fixed pass, not a learned stopping policy. Its final `stop` event is not a sampled STOP action. |
| How is STOP scored? | It is a legal action in the same shared linear scorer and softmax. Proposed features include a STOP indicator and remaining candidate count. | Exact feature ordering, normalization, and values for inapplicable bundle features are not frozen in code. |
| What changes during an episode? | Selected set, budget balances, action mask, and action history. | Proposed RL semantics. No parameter update occurs after an individual SELECT. |
| What is trained? | Only the shared numerical selection/STOP weights `theta`; no trainable graph encoder, graph builder, generator, judge, or LLM weights. | Trainer remains proposed. The diagnostic's hand-set intent priorities are not trained RL weights. |
| Fixed Skill vs outer editor? | Inner policy training holds Skill and all other non-policy components fixed. An optional outer editor changes one soft rule between training runs from aggregated structural diagnostics, then freezes it before retraining. | Separate proposed interfaces. No automatic natural-language gradient through Skill text. |

### Cost accounting

Let `U(B)` be the source-unit set of bundle `B`, and `U(I)` the union over all
selected bundles. The implemented source-count convention is:

```text
delta_source(B | I) = |U(B) minus U(I)|
b_source_next = b_source - delta_source(B | I)
```

Each source sentence/fragment has unit cost 1. Necessary context counts too.
Shared evidence is counted once even when it supports different intents.
The current diagnostic's character cost is the sum of `len(source_text)` over
that same union. This is a source-character cost, not generated-card length.

The RL design separately proposes a final display-text budget including visible
citations. Its counting unit and treatment of headings, repeated citations,
assembly, and deduplication have not yet been specified as an executable
contract. The report therefore does not claim that the diagnostic already
enforces that budget. Its teaching episode assumes this limit is nonbinding.

### SELECT and STOP

SELECT must refer to an unselected candidate with usable sources, a complete
required closure, a permitted intent, and affordable incremental costs. For
unresolved bindings, only a permitted verification template can be legal; the
policy cannot override a hard failure by giving it a large score.

STOP is a distinct action with the same softmax denominator as SELECT actions.
Its indicator allows a learned action-specific weight within the shared linear
vector. It consumes no additional evidence or card. An automatically terminated
episode does not create an additional sampled action or a fictitious log
probability. The trainer will need to implement this distinction explicitly.

### Structural features and information boundary

The design lists approximately 15–30 numerical/one-hot features: intent and
relation types; dependencies and bound conditions; unresolved states; clipped
document/assessed-relation counts; incremental source and display costs;
source-overlap ratio; already selected intents/new intent; remaining budget
ratios; STOP indicator; and remaining candidates. Frequency is a possible
feature, not a ground-truth importance score. Attribution mentions are not
necessarily distinct people. Normalization must use training cases only.

The selector uses anonymous references solely to locate evidence and assemble
actions. They are not learned ID embeddings. The generator resolves selected
references to permitted pre-negotiation text. Only the internal evaluator
accesses completed transcripts, extracted actual issues, and matching matrices.
The learner uses anonymous features/actions/log probabilities and numerical
rewards. These interface boundaries are not a formal privacy guarantee.

## One consistent synthetic teaching case

Figure 1 contains four source units: a buyer's delivery-extension request, the
supplier's conditional acceptance, a prerequisite that the buyer provide an
additional guarantee, and the buyer's opposing no-additional-guarantee
requirement. The commitment's scope is this delivery extension. The retrieval
group is indexing metadata, not a fifth evidence unit or an agreement relation.
Assume no extra scope/context source is needed in this simplified case.

The complete condition bundle uses the first three units; the complete conflict
bundle uses the prerequisite and opposing requirement. Their sizes are 3 and 2,
with one shared prerequisite. Fixed source budget is 5, card cap is 2, and the
text limit is assumed nonbinding. The report's actual teaching trajectory is:

```text
start:                    I = {},                   source balance = 5
SELECT(condition bundle): I = {condition bundle},  source balance = 2
STOP:                     I = {condition bundle},  source balance = 2
```

The conflict bundle is still legal at STOP. Choosing it instead would add one
unit, leaving one; there would then be two selected bundles/cards. This is an
alternative transition, not a claim that the displayed trajectory selected it.

A hypothetical single card for the selected condition bundle could say:
“Prepare the buyer's request to extend delivery; confirm that the supplier's
acceptance requires an additional guarantee from the buyer before relying on
that acceptance.” The example assumes the evaluator extracts two distinct
points: the buyer's extension request and the supplier's necessary guarantee
condition. One bundle → one card → two points is deliberate. Source quotations
and repeated template text do not create extra preparation points.

The three hypothetical actual issues are (i) the buyer's extension request,
(ii) the supplier's conditional acceptance, and (iii) the buyer's no-guarantee
objection. The first two points match the first two issues; neither covers the
third. An anticipation of the request alone does not assert unconditional
acceptance, so it need not include the acceptance condition to match the
separate request issue.

```text
                          extension   conditional acceptance   no-guarantee
prepare buyer's request       1                  0                    0
check supplier's condition    0                  1                    0

n = 2; m = 3; W = 1 + 1 = 2
R = 2W / (n + m) = 4/5 = 0.8
extra unrelated point: n = 3, W = 2, R = 4/6 = 2/3
```

These scores are illustrative assignments, not outputs of a calibrated judge.
The partial-credit rule permits missing nonessential detail only when actor,
stance, and necessary conditions are intact. Omitting a required guarantee is
not partial coverage: it changes when acceptance holds and scores zero. A
missing optional procedural detail could receive 0.5; whether that detail is
optional must be established by the rubric/source evidence, not guessed.

## Reward and updates

Use maximum-weight one-to-one matching over atomic points and deduplicated
actual issues, allowing unmatched items. The matching family is written in a
calligraphic/fraktur font in the PDF; `M=4` denotes sampled trajectories and is a
different object. Unsupported generated points remain in `n` with zero match
scores. Scoring failures are missing measurements, not automatically zero.
Empty output with nonempty issues earns zero; cases with no actual issues are
reported separately, not given perfect scores.

For one case and one frozen policy, independently sample four complete episodes.
For each, generate/assemble preparation and score it internally. Intermediate
rewards are zero; discount is 1; reward arrives only at termination. For each
trajectory subtract the mean terminal reward of the other three. Treat the
advantages as constants in REINFORCE, update `theta` once, then resample from the
updated policy. No replay-based repeated ordinary REINFORCE updates and no
per-SELECT update are part of this version.

Fixed per-bundle cards and internal matching scores may be cached according to
the existing proposal. Deduplicate exact preparation points before counting `n`.
If cross-card rewriting changes the assessed content, regenerate and re-evaluate
the final brief; the old per-card scores are not automatically valid.

## Pending definitions and work — no implied implementation

1. **Final display-text budget contract:** counting unit, visible citation and formatting costs, deduplication/assembly accounting, and pre-SELECT feasibility checks. Existing source-character accounting cannot be relabeled as this contract.
2. **Frozen feature encoding:** exact dimensions/order, clipping/normalization, overlap denominator, and treatment of fields inapplicable to STOP. The shared scorer and softmax are specified; this numerical interface is not yet implemented/frozen.
3. **Generation/extraction/judge contract:** versioned card template, atomic-point splitting and duplicate criteria, issue scope, operational partial-credit rubric, error handling, and human calibration. These are proposed components, not completed validation.
4. **Training/evaluation configuration:** executable interactive environment, checkpoint selection, scenario-family splits, seeds, and chosen hyperparameters still require implementation/configuration. The update algorithm itself is already specified and was not changed in this revision.

Current STOP legality, source-union charging, the one-card-per-bundle v1 proposal,
and separation of inner numerical training from outer Skill editing are supported
by the design sources; they are not listed as new unresolved method choices.

## Independent-reader check

This is an editorial self-check, not a new human study or external reviewer claim.

- What is learned? Section 3 identifies only the linear weights `theta`.
- How does selection begin/end? The episode table and legal STOP/automatic termination paragraph show initialization, SELECT, remaining budget, and STOP.
- Which quantities differ? Sections 3–4 separate source budget, card cap, bundles, cards, atomic points, and actual issues.
- How is reward obtained? Section 4 gives both data streams, the score rubric, a complete 2-by-3 matrix, and `W=2, R=0.8`.
- When are parameters updated? Figure 2 and Section 5 distinguish state transitions from a single update after four independent trajectories.
- Is code knowledge needed? Figure 1 uses meaningful synthetic roles; Figure 2 uses component names. Neither figure requires engineering identifiers.
- What is not implemented? The final paragraph of Section 5 and the pending list above make the boundary explicit.
