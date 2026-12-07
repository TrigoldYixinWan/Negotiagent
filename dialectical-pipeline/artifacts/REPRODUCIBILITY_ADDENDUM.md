# Reproducibility & Methodological Addendum (`codex/icl-semantic-pipeline`)

This addendum documents all newly tracked files, `.gitignore` adjustments, deterministic verification scripts, and methodological clarifications requested for the final paper revision on branch `codex/icl-semantic-pipeline`.

---

## 1. Inventory of Newly Committed Files

### 1.1 Replay-Required `outputs/` Inputs (`.gitignore` Allowlist)

Previously, `/outputs/` was ignored globally in `.gitignore`. We updated `.gitignore` to ignore `/outputs/*` by default while explicitly allowlisting **only the 7 paths (12 files, ~2.04 MB total)** required to run all replay scripts and unit tests offline:

- `outputs/dialectical-pilot-2026-11-29/model-input/coarse-graph-manifest.json`
- `outputs/dialectical-transcript-pilot-2026-11-29/model-input/manifest.json`
- `outputs/dialectical-transcript-pilot-2026-11-29/retrain-budget-f1-topology/frozen-candidates.json`
- `outputs/dialectical-transcript-pilot-2026-11-29/retrain-budget-f1-topology/train-references.json`
- `outputs/dialectical-transcript-pilot-2026-11-29/raw-graph-transcript-alignment/comparison.json`
- `outputs/dialectical-transcript-pilot-2026-11-29/raw-graph-transcript-alignment/review-only/{epa,osage,port}.json`
- `outputs/dialectical-transcript-pilot-2026-11-29/review-only/scoring-rewards-v2/{bia-osage-minerals-public-before-2013-03-13,epa-cdr-public-before-2017-09-13,port-st-lucie-local298-public-before-2026-02-02,transcript-scoring-diagnostics}.json`

### 1.2 Multi-Turn Depth Code & `F_beta@D2` Scripts

- `dialectical-pipeline/evaluation/multiturn-depth-recall.mjs`: Core deterministic multi-turn chain builder and Depth-1/2/3 scorer (`0` LLM calls).
- `dialectical-pipeline/experiments/multiturn-depth/run-multiturn-depth-eval.mjs`: CLI replay driver generating `multiturn-depth-report.json`.
- `tests/multiturn-depth-recall.test.mjs`: Unit and parity test suite (`4/4` tests passing).
- `dialectical-pipeline/experiments/multiturn-depth/compute-fbeta-summary.mjs`: Zero-dependency script reading `multiturn-depth-report.json` (`full_with_citations:standard`) and generating `dialectical-pipeline/artifacts/multiturn-depth/fbeta-depth2-summary.json` and `fbeta-depth2-summary.md`.

### 1.3 L2S / REINFORCE LOFO Audit (`dialectical-pipeline/artifacts/l2s-lofo-audit/`)

- `lofo-benchmark.json`, `lofo-benchmark.md` (rendered in English from JSON), and `training-report.json`: Exact frozen `retrain-l2s-review` benchmark run on `frozen-candidates.json` (SHA-256 digest `78753407393297520a71b5911a79494c61ee6e6220f3095751812c38d6b0562a`, `seed = 1`, `iterations = 50`, `samples = 6`, `beamWidth = 4`), reporting **Plan B = `0.3040`**, **15-dim REINFORCE LOFO = `0.5570`**, **AggreVaTe L2S In-Sample = `0.7221`**, **AggreVaTe L2S LOFO = `0.5993`**, and **`devReadinessGate.passed = true`**.
- `lofo-benchmark-head-2293c3d.{json,md}`: Live re-execution of `lofo-and-search-audit.mjs` at commit `2293c3d` using the exact command below:
  ```bash
  node --import tsx dialectical-pipeline/selection/lofo-and-search-audit.mjs \
    --frozen-candidates outputs/dialectical-transcript-pilot-2026-11-29/retrain-budget-f1-topology/frozen-candidates.json \
    --train-references outputs/dialectical-transcript-pilot-2026-11-29/retrain-budget-f1-topology/train-references.json \
    --splits dialectical-pipeline/training_materials/pilot-family-splits.json \
    --out-dir dialectical-pipeline/artifacts/l2s-lofo-audit \
    --seed 1 --iterations 50 --samples 6 --beam-width 4
  ```
  - **Important Provenance Note on Score Difference Between Runs:** Comparing `lofo-benchmark.json` vs. `lofo-benchmark-head-2293c3d.json` shows identical Plan B selected bundle IDs, identical `rawF1` (`0.0306` Osage, `0.0899` EPA, `0.0465` Port), and identical `weightedRecall` (`0.0207`, `0.0678`, `0.0370`), but different composite `reward` (`0.3040` vs. `0.6375` for Plan B; `0.5993` vs. `0.4548` for L2S LOFO). This occurs because commit `0dcc8d6` (`Publish updated dialectical negotiation research pipeline`) updated `downstreamUtilityScore()` in `dialectical-pipeline/selection/downstream-utility.mjs` to `2.5 * hotspotCoverage + 0.5 * effectiveResponse - 0.5 * cognitiveOverhead` after the original `0.3040 / 0.5993` benchmark was captured.
  - **Legacy 11-Feature REINFORCE (`0.9185 -> 0.2694`, EPA `0.0000`, Port `-0.1401`):** Those baseline diagnostic numbers come from the pre-`0dcc8d6` 11-feature `subgraph-linear-2` architecture documented in `docs/reports/plan-a-expert-handoff.zh.md` before `lofo-and-search-audit.mjs` and the 15-feature `subgraph-value-1` upgrade were committed in `0dcc8d6`.

---

## 2. Clarifications on Metrics, Case Artifacts & Hyperparameters

### 2.1 `F2@D2` and `F0.5@D2` Aggregation Definitions

Running `node dialectical-pipeline/experiments/multiturn-depth/compute-fbeta-summary.mjs` outputs both definitions transparently in `fbeta-depth2-summary.{json,md}`:
1. **Macro-`(P, R)` $F_\beta@\text{D2}$** ($F_\beta$ evaluated on slice macro-averaged Precision and Weighted Recall): reproduces **Ours = `0.3058` (`F0.5@D2`), `0.1700` (`F2@D2`)** and **Stage-1 = `0.2457` (`F2@D2`)** on `all6Combined`, **Ours = `0.2026`** (`labor2`) and **`0.2813`** (`blindOod2`), giving **`2.01x–10.34x`** (`labor2: 2.01x`, `all6Combined: 3.35x`, `blindOod2: 10.34x`) over `chatbot:long_context_default`.
2. **Per-Case Macro-Averaged $F_\beta@\text{D2}$** (mean of per-case $F_\beta$, matching how `multiturn-depth-report.json` aggregates `F1@D2` at `0.1739`): yields **Ours = `0.2099` (`F0.5@D2`), `0.1546` (`F2@D2`)** vs. **Stage-1 = `0.2057` (`F2@D2`)** on `all6Combined`, with `Ours / GPT-6.2-Sol` ratios **`1.91x–8.69x`** (`labor2: 1.91x`, `all6Combined: 3.14x`, `blindOod2: 8.69x`). Both definitions support the identical qualitative conclusion.

### 2.2 Locating the Port St. Lucie "25-Word Anchor"

- In `outputs/dialectical-transcript-pilot-2026-11-29/retrain-budget-f1-topology/frozen-candidates.json` under `bySnapshot["port-st-lucie-local298-public-before-2026-02-02"].prep.bundles`:
  - Bundle ID: `card:prop:fope-contract-change-summary:p9:0`
  - Field: `card.displayedPoints[0].anchors[0].quote`
  - Exact text (25 words): *"The chart also notes changes to the choice of representation at grievance or investigatory meetings, the handling of donated sick time, and the successor-request deadline."*
- Why `card.text` omits it verbatim: `shortQuote(anchor, maxQuoteChars)` in `dialectical-pipeline/rendering/decision-cards.mjs` returns `null` when a quote exceeds `maxQuoteChars`, causing `card.text` to display a length-truncated placeholder template while preserving the full quote inside `displayedPoints[0].anchors[0].quote`.

### 2.3 Method & Protocol Details (P1 #7–#10 & P2 #11–#12)

- **Model & Generation Settings (P1 #7):** Across all cached JSON reports (`chatbot-control-report.json`, `blind-report.json`, `same-domain-report.json`, and `frozen-candidates.json`), the model is **`gpt-6.2-sol`** for graph building, chatbot baselines, and transcript scoring. (`GPT-6-Astra` appears only in slide copy and should be standardized to `gpt-6.2-sol` in the paper; `temperature = 0` is explicitly defaulted in `dialectical-pipeline/adapters/semantic-link-chat-adapter.mjs`, with no `reasoning_effort` parameter passed.) Run timestamps span **`2026-11-29`** (Train-3 frozen artifacts and LOFO pilots) through **`2026-11-30T03:03:40Z`** (`chatbot-control-report.json`).
- **Graph Build Differences Between Train-3 and Test Cases (P1 #8):** `frozen-candidates.json` shows Train-3 (`Osage`, `EPA`, `Port`) used sparse Plan B settings (`atomization: "extractive"`, `coarse: true`, `localRadius: 0`, `denseTop: 1`, `maxPlannedPairs: 300`), yielding `8 / 11 / 12` dialectical edges. Subsequent `v2` / unseen evaluations (`W3C`, `FDA`, `Spokane`) widened pair generation to `localRadius: ±2`, `denseTop: 2`, `maxPlannedPairs: 300` (see `graphBuildDiagnostics` in `blind-report.json`), yielding `74–83` edges while keeping extractive+coarse mode for strict character-offset preservation and API cost/latency control.
- **EPA Human Audit Form (P1 #9):** The judgment table in `docs/reports/epa-f1-human-audit.zh.md` currently remains empty (`0` checked items, `0` filled rows).
- **Constants & Case Selection (P1 #10):** `(4 cards, 3,500 B, 8 sources)` was fixed as a first-screen cognitive budget; `{0.28, 0.22, 0.18}` is the Stage-1 stemmed-Jaccard deduplication sweep (`0.22` Pareto knee); the 8 cases were selected from public multi-domain negotiation screenings in `dialectical-pipeline/training_materials/*-screen.md`.
- **Kyoto & Panama Confirmation (P2 #11):** Verified across the entire repository and `outputs/`: only raw source materials exist under `training_materials/`; zero graphs, hotspots, or evaluation outputs exist for `kyoto` or `panama`.
- **Repeated Runs (P2 #12):** Only single-seed runs (`seed = 1`) exist for final reported evaluations; earlier iterative RL reward tuning folders exist locally in `outputs/dialectical-transcript-pilot-2026-11-29/` (`fit/`, `fit-v2/`, `rewards/`), with no multi-seed LLM graph rebuilds or duplicate chatbot/hotspot extractions.
- **Items Requiring Direct Lead-Author Confirmation (P1 #6 & Deck Typo):** Authorship/prompting of `before/*.txt` summaries (and confirming whether writers/topic-seed selectors had zero exposure to post-meeting minutes beyond the documented pre-meeting agendas in `case.json.scopeBasis`), plus confirming the slide label normalization (`GPT-6-Astra` -> `gpt-6.2-sol`), are flagged for the lead author's direct sign-off.
