# Checkpoint2 reflection: two-page English LaTeX report

This self-contained source project produces a two-page PDF, including two
English vector diagrams, core equations, and concise source notes. Both diagrams
are synthetic; there is no real negotiation text, graph export, or transcript in
the package.

## Build

With a current TeX Live or MiKTeX installation, run from this directory:

```sh
latexmk -pdf -interaction=nonstopmode -halt-on-error main.tex
```

Alternatively:

```sh
pdflatex -interaction=nonstopmode -halt-on-error main.tex
pdflatex -interaction=nonstopmode -halt-on-error main.tex
```

Tectonic is also supported (and was used to export the delivered PDF):

```sh
tectonic --keep-logs --keep-intermediates main.tex
```

An initial Tectonic build may download standard TeX packages into its local
cache. These are compiler dependencies, not document content or external figures.

Upload all source files to Overleaf and select `main.tex` with pdfLaTeX to build
there. No shell escape, external drawing service, image downloads, or BibTeX run
is required. Standard dependencies: geometry, fontenc, lmodern, microtype,
amsmath/amssymb, graphicx/xcolor, TikZ/PGF, enumitem, titlesec, caption, hyperref.

## Files

- `main.tex`: editable English report; includes its short source notes.
- `figures/anonymous-graph.tex`: editable TikZ information graph.
- `figures/graph-policy-loop.tex`: editable TikZ exploration/training loop.
- `main.pdf`: compiled two-page deliverable.
- `compile.log`: final compilation diagnostics, included for reproducibility.
- `BUILD-VERIFICATION.md`: checks for page count, typesetting, and source portability.

The source has an explicit page break between the policy definition and reward
section. All figures are generated from TikZ at compile time; no Chinese figure
assets are needed.

## Content and attribution

The report condenses the reviewed Chinese report and preserves its evidence
boundaries. Checkpoint2 already restricted the editor to aggregate scores and did
not require a full POMDP. Text memorization is a risk, not a demonstrated complete
loss of generalization. Scalar rewards permit policy gradients; the concern is
poor credit assignment and limited independent data. The proposed RL trainer and
semantic reward pipeline are not presented as completed experiments.

Local source records used in preparation (not required for compilation):

1. User-provided `Checkpoint2.pdf`, pages 1-2.
2. `semantic-graph-pipeline/exports/shared_negotiation_graph_v3/INTEGRATION_REPORT.md`.
3. `semantic-graph-pipeline/docs/SHARED_GRADED_WORKFLOW.md`.
4. `docs/skills/graph-evidence-planner/references/real-graph-run.md`.
5. `docs/skills/graph-evidence-planner/references/rl-training-workflow.md`.
6. `docs/reports/checkpoint2-graph-rl-review.zh.md`.

Method reference: Ahmadian et al., ACL 2024,
[Back to Basics: Revisiting REINFORCE-Style Optimization for Learning from Human Feedback in LLMs](https://aclanthology.org/2024.acl-long.662/).
