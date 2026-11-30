# Checkpoint 3 Report

For the current paper direction, see [semantic links for budgeted in-context feedback](../../nlp-argument-annotation.zh.md) and the [quality–latency evaluation](../nlp-argument-annotation-experiments.zh.md). This report records the preparation-coverage checkpoint.

**Improving Preparation Coverage in a Negotiation Assistant**  
Ruoxi An, Yixin Wan, Alvena Prakash

Revised three-page English report: two pages of main text and a third-page
Appendix A. The two diagrams are editable, synthetic TikZ
figures with meaningful labels and no visible engineering identifiers. Headings are black.
No real negotiation passages, graph exports, document payloads, or transcripts
are included. The six bundled prompt files are generic instruction templates.

Current scope: defer Checkpoint 2's Research Question 3 on MARL simulation of human negotiation behavior, and focus on grounded similarity between generated preparation and actual negotiation dialogue.

## Compile

Run from this directory with a current TeX Live or MiKTeX installation:

```sh
latexmk -pdf -interaction=nonstopmode -halt-on-error main.tex
```

Or run `pdflatex -interaction=nonstopmode -halt-on-error main.tex` twice.
The delivered PDF was built using Tectonic:

```sh
tectonic --keep-logs --keep-intermediates main.tex
```

Tectonic may download standard TeX dependencies on the first build. On Overleaf,
upload the source project and select `main.tex` with pdfLaTeX. No shell escape,
external image service, BibTeX run, or Python execution is needed to compile.

## Contents

- `main.tex`: two-page body, author line, episode table, matching matrix, and core formulas; no inline citations or bibliography.
- `appendix.tex`: third-page appendix with six groups of core ICL prompt clauses.
- `figures/anonymous-graph.tex`: readable synthetic delivery/guarantee graph, with typed relations and separate retrieval membership.
- `figures/graph-policy-loop.tex`: within-episode state loop and between-batch parameter-update loop.
- `METHOD-NOTES.md`: implementation/design audit, full definitions, the consistent teaching case, and pending method decisions.
- `REVISION-NOTES.zh.md`: concise Chinese change summary and outstanding items.
- `prompts/*.md`: complete snapshots of the six current repository templates.
- `prompt-excerpts.json`: selected clauses and concise explanations.
- `prompt-provenance.json`: template paths, SHA-256 hashes, and clause counts.
- `build_appendix.py`: optional, standard-library-only clause verification and regeneration.
- `main.pdf`, `compile.log`, `BUILD-VERIFICATION.md`: compiled report and validation record.

To revise the appendix, edit `prompt-excerpts.json`, run `python build_appendix.py`,
then compile. The script checks every quoted clause against its bundled template.
Snapshots describe the current repository templates, not a claim that these exact
bytes were used in every historical graph-building run.

## Evidence boundaries

Checkpoint 2 restricted its editors to aggregate scores and did not require a
full POMDP. The reflection describes memorization and credit-assignment risks;
it does not assert observed complete non-generalization or implemented POMDP
training. The RL trainer and semantic reward pipeline remain proposals.

Local source records used for the body (not needed for compilation):

1. The user-provided `Checkpoint2.pdf`, pages 1-2.
2. `semantic-graph-pipeline/exports/shared_negotiation_graph_v3/INTEGRATION_REPORT.md`.
3. `semantic-graph-pipeline/docs/SHARED_GRADED_WORKFLOW.md`.
4. `docs/skills/graph-evidence-planner/references/real-graph-run.md`.
5. `docs/skills/graph-evidence-planner/references/rl-training-workflow.md`.
