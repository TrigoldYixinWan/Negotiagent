# Dialectical Pipeline Artifacts & Evaluation Benchmarks

This directory stores clean, reproducible checkpoints, evaluation reports, cached unseen-case graphs/hotspots, and self-contained evaluation scripts for `dialectical-pipeline`.

All files in this directory use **pure English** and **repository-relative paths** so every evaluation can be inspected and replayed deterministically without external scratch directories.

## Directory Structure

```text
dialectical-pipeline/artifacts/
├── README.md
├── checkpoints/
│   └── v1-lofo-02411/
│       ├── CHECKPOINT_MANIFEST.json        # Checkpoint v1 provenance & SHA-256 manifest
│       ├── extraction-coverage-v1.json     # Train-3 v1 coverage evaluation report
│       └── v1-lofo-02411-snapshot.zip      # Archived v1 code & test snapshot
├── train-pareto-v2/
│   ├── coverage-report.json                # Stage-1 Pareto sweep + Stage-2 Train-3 LOFO report
│   └── policies-train3.json                # Frozen Train-3 L2S policies per arm
├── blind-ood-v2/
│   ├── blind-report.json                   # Cross-domain blind OOD report (W3C AGWG, FDA PDUFA7)
│   ├── graph-w3c.json                      # Cached W3C AGWG v2 graph (builder: gpt-6.2-sol)
│   ├── graph-fda.json                      # Cached FDA PDUFA7 v2 graph (builder: gpt-6.2-sol)
│   ├── point-scores-w3c.json               # Independent transcript point-to-hotspot alignment
│   ├── point-scores-fda.json               # Independent transcript point-to-hotspot alignment
│   └── review-only/
│       ├── hotspots-w3c.json               # Review-only transcript hotspots (36 hotspots)
│       ├── hotspots-fda.json               # Review-only transcript hotspots (3 hotspots)
│       └── records/                        # Archived unseen official records (`w3c`, `fda` txt/pdf)
├── same-domain-blind/
│   ├── same-domain-report.json             # Same-domain 2-group blind report
│   ├── graph-spokane.json                  # Cached Spokane v2 graph (builder: gpt-6.2-sol)
│   ├── point-scores-spokane.json           # Independent transcript point-to-hotspot alignment
│   └── review-only/
│       ├── hotspots-spokane.json           # Review-only transcript hotspots (12 hotspots)
│       └── records/                        # Archived Spokane minutes text (`spokane-2022-03-30.txt`)
├── chatbot-control/
│   ├── chatbot-control-report.json         # General chatbot control-group report (6 cases x 3 profiles)
│   ├── chatbot-control-summary.md          # Markdown tables comparing chatbots vs. dialectical arms
│   ├── generations/<profile>/<case>.json   # Cached chatbot JSON outputs (`gpt-6.2-sol`)
│   └── point-scores/<case>.json            # Cached independent transcript scores (`gpt-6.2-sol`)
└── scripts/
    ├── run-blind-ood-eval.mjs              # Reproduces policies-train3.json & blind-report.json
    └── run-same-domain-eval.mjs            # Reproduces same-domain-report.json
```

## Sealed Splits & Exclusions

- **Dev split (`kyoto`)**: Strictly sealed and untouched.
- **Test split (`panama`)**: Strictly sealed and untouched.
- **Spokane (`spokane-county-master-coalition-before-2022-03-30`)**: Evaluated read-only from its local official meeting minutes archive as part of the public-sector labor same-domain holdout check (`Group 2`) without touching `kyoto` or `panama`.
- **Excluded raw artifacts**: Bulky raw LLM request/response caches, legacy scratch adapters, and full official PDF/transcript dumps are intentionally omitted from `artifacts/` to keep the repository clean. Cached `graph-*.json`, `point-scores-*.json`, and `review-only/hotspots-*.json` files allow **zero-LLM-call deterministic replay** of all reported Stage-1/Stage-2 evaluations.

## Key Re-Verified Metrics

### 1. Checkpoint v1 Baseline (`checkpoints/v1-lofo-02411/`)

Captured at `71/71` passing tests across 11 suites (`CHECKPOINT_MANIFEST.json`):

| Stage / Arm | Weighted Recall | Plain Recall | Precision | F1 |
| --- | ---: | ---: | ---: | ---: |
| Stage 1 Raw Full Graph (`allGraph`) | 0.4640 | 0.4778 | — | 0.1794 |
| Stage 1 All Nodes (`allNodes`) | 0.4640 | 0.4778 | — | 0.1930 |
| Stage 2 `graph_only_linguistic` LOFO (`v1`) | 0.1523 | 0.1417 | 0.6429 | 0.2411 |

### 2. Pareto v2 Optimization on Train-3 (`train-pareto-v2/coverage-report.json`)

Evaluated across `Osage` (60 hotspots), `EPA` (24 hotspots), and `Port St. Lucie` (12 hotspots):

- **Stage-1 Raw Graph Pareto Knee (`purify_0.22_pareto_knee`)**: Reduces candidate units from `340` (`allGraph`) to `246` with zero weighted-recall loss (`0.4640` weighted recall, `0.4778` plain recall), raising precision from `0.1199` to `0.1573` and F1 from `0.1794` to `0.2215`.
- **Stage-2 Targets vs. Pareto Balance Point**: Extracted selection must maintain recall `>= 10%` of the Pareto knee (`>= 0.0464` weighted recall / `>= 0.0478` plain recall) and F1 at least `+15%` higher (`>= 0.2547`).

| Arm (Train-3 Beam LOFO) | Weighted Recall | Plain Recall | Precision | F1 | Card F1 | Faithfulness |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `raw_retrieval` (Purified) | 0.1209 | 0.1139 | 0.6667 | 0.1989 | 0.1989 | 0.6250 |
| `graph_only_legacy` | 0.1523 | 0.1417 | 0.7500 | 0.2432 | 0.2432 | 0.6250 |
| `graph_only_linguistic` (v1) | 0.1479 | 0.1333 | 0.7500 | 0.2357 | 0.2357 | 0.5833 |
| **`graph_only_purified` (v2)** | **0.1749** | **0.1556** | **0.8333** | **0.2793** | **0.2793** | **0.6250** |
| `graph_plus_raw` (Hybrid) | 0.1140 | 0.1083 | 0.5833 | 0.1862 | 0.1862 | 0.5833 |

`graph_only_purified` achieves **+26.1% F1** (`0.2793` vs. `0.2215`) and **37.7% weighted-recall retention** (`0.1749` vs. `0.4640`) relative to the Stage-1 Pareto balance point, outperforming `raw_retrieval` by **+40.4% F1** (`0.2793` vs. `0.1989`).

### 3. Cross-Domain Blind OOD (`blind-ood-v2/blind-report.json`)

Frozen Train-3 policies evaluated zero-shot on unseen standards/regulatory cases built with `gpt-6.2-sol` (`W3C AGWG`: 36 hotspots; `FDA PDUFA7`: 3 hotspots):

- **Stage-1 Pareto Knee (`purify_0.22_pareto_knee`)**: `0.6662` weighted recall (`0.6180` W3C / `0.7143` FDA), `0.6250` plain recall, `0.1332` precision, `0.1966` macro F1 (vs. `0.1236` F1 on raw `allGraph`, `358 -> 176` units).
- **Stage-2 Frozen Zero-Shot Transfer (Beam Macro)**:
  - `graph_only_purified`: **0.2291 F1**, `0.2536` weighted recall, `0.5000` precision (`W3C` `0.1424` F1 / `0.7500` prec; `FDA` `0.3158` F1 / `0.2500` prec)
  - `raw_retrieval`: `0.1746` F1, `0.1653` weighted recall, `0.3750` precision (`graph_only_purified` leads by **+31.2% F1**)
  - `graph_plus_raw`: `0.2076` F1, `0.1878` weighted recall, `0.3393` precision

### 4. Same-Domain 2-Group Blind Evaluation (`same-domain-blind/same-domain-report.json`)

- **Group 1 — Federal Regulatory (`Osage`, `EPA`, `FDA PDUFA7`)**:
  - **Stage-1 Pareto Knee**: `0.5787` weighted recall, `0.5611` plain recall, `0.2002` F1 (`392 -> 256` units).
  - **Zero-Shot `Osage + EPA -> FDA` (Beam)**: `graph_only_purified` reaches **0.3158 F1** (`0.4286` weighted recall) vs. `raw_retrieval` `0.2667` F1 (`0.2857` weighted recall).
  - **3-Fold Within-Domain LOFO (Beam)**: `graph_only_purified` reaches **0.2562 F1** (`0.2313` weighted recall, `0.6667` precision) vs. `raw_retrieval` `0.2116` F1 (`0.1668` weighted recall, `0.5833` precision).
- **Group 2 — Public-Sector Labor (`Port St. Lucie`, `Spokane`)**:
  - **Stage-1 Pareto Knee**: `0.3334` weighted recall, `0.3334` plain recall, `0.0875` F1 (`318 -> 158` units; `Spokane` `78` purified units covering `3/12` hotspots).
  - **2-Fold Within-Domain CV (`Port <-> Spokane`, Beam)**: `graph_only_purified` reaches **0.2274 F1** (`0.2857` card F1, `0.1852` weighted recall, `0.5962` faithfulness) vs. `raw_retrieval` `0.1912` F1 (`0.1296` weighted recall).
  - **Zero-Shot `Port -> Spokane` (Beam)**: Because single-case `Port St. Lucie` training only exposes `12` hotspots with sparse pure-graph positive edges, zero-shot transfer picks proposition nodes (`0.1143` F1 vs. `raw_retrieval` `0.1538` F1), whereas the **Spokane Bounded Oracle** shows the `graph_only_purified` candidate pool reaches `0.2020` F1 / `0.3125` card F1 (`1.0000` card precision, `1.0000` faithfulness) within `2` cards.

### 5. General Chatbot Control Group (`chatbot-control/chatbot-control-report.json`)

> For a zero-dependency standalone handoff folder containing the code, 6-case data, frozen hotspots, cached results, tests, and guide ready to copy anywhere, see [`dialectical-pipeline/chatbot-control-handoff/`](../chatbot-control-handoff/README.md).

Three general chatbot baselines built from `gpt-6.2-sol` and scored under the same `gpt-6.2-sol` transcript hotspot rubric across all 6 non-sealed cases (`osage`, `epa`, `port`, `w3c`, `fda`, `spokane`):

| Arm / Slice | `long_context_default` F1 | `long_context_matched4` F1 | `hybrid_rag_matched4` F1 | Dialectical `graph_only_purified` F1 |
| --- | ---: | ---: | ---: | ---: |
| All 6 Non-Sealed Cases Macro | 0.0830 (`faith. 0.5099`) | 0.0546 (`faith. 0.3750`) | 0.0356 (`faith. 0.5833`) | — |
| Train-3 Macro (`Osage, EPA, Port`) | 0.0508 | 0.0580 | 0.0199 | **0.2793** (LOFO) |
| Cross-Domain Blind OOD (`W3C, FDA`) | 0.0396 | 0.0000 | 0.0000 | **0.2291** (Zero-Shot) |
| Same-Domain Labor (`Port, Spokane`) | 0.1822 | 0.1341 | 0.0769 | **0.2274** (2-Fold CV) |

Even with zero invalid verbatim quote strings (`invalidCitations: 0`), ungrounded synthesis in free-form chatbot summaries (`faithfulness` `0.3750–0.5833`, vs. unconstrained semantic F1 `0.3072` on `long_context_matched4`) reduces grounded hotspot F1 sharply compared to `graph_only_purified`. See [`chatbot-control-summary.md`](chatbot-control/chatbot-control-summary.md).

### 6. Progressive Multi-Turn Follow-Up Depth Recall (`multiturn-depth/multiturn-depth-report.json`)

Evaluates whether grounded preparation items also anticipate novel, pre-meeting-reachable follow-up keywords when the transcript continues on the same topic across turns (`Depth-1 -> Depth-2 -> Depth-3`), with zero retraining and zero LLM calls (`52/52` reconstructed arm-case Depth-1 scores verified at `0.0000` parity difference):

| Slice / Arm | Depth-1 F1 | Depth-2 F1 | Depth-3 F1 | D2 Weighted Retention |
| --- | ---: | ---: | ---: | ---: |
| All-6 Non-Sealed Cases — `dialectical:graph_only_purified` | **0.2351** | **0.1739** | **0.1549** | **80.3%** |
| All-6 Non-Sealed Cases — `dialectical:raw_retrieval` | 0.1833 | 0.1362 | 0.1362 | 79.2% |
| All-6 Non-Sealed Cases — `chatbot:long_context_default` | 0.0830 | 0.0608 | 0.0608 | 70.4% |
| All-6 Non-Sealed Cases — `chatbot:long_context_matched4` | 0.0546 | 0.0546 | 0.0546 | 100.0% |
| Train-3 Macro — `dialectical:graph_only_purified` (LOFO) | **0.2793** | **0.1570** | **0.1570** | 58.5% |
| Cross-Domain Blind OOD (`W3C, FDA`) — `dialectical:graph_only_purified` | **0.2291** | **0.2291** | **0.2291** | **100.0%** |
| Same-Domain Labor (`Port, Spokane`) — `dialectical:graph_only_purified` | **0.2273** | **0.2273** | **0.1702** | **100.0%** |

See [`multiturn-depth-summary.md`](multiturn-depth/multiturn-depth-summary.md).

## Reproduction Commands

Run from the repository root (`Shell4Simu1/`):

```powershell
# 1. Run core unit tests + deterministic fixture check
node --import tsx --test tests/dialectical-assistance.test.mjs tests/dialectical-graph.test.mjs tests/decision-cards.test.mjs tests/subgraph-selector.test.mjs tests/argument-context.test.mjs tests/semantic-links.test.mjs tests/semantic-argument-experiment.test.mjs tests/frozen-selection-candidates.test.mjs tests/transcript-scoring.test.mjs tests/dialectical-revision.test.mjs tests/negotiation-study.test.mjs tests/critic-pilot.test.mjs tests/transcript-input.test.mjs tests/sandbox-skill-evolution.test.mjs tests/chatbot-control-experiment.test.mjs tests/multiturn-depth-recall.test.mjs
node --import tsx dialectical-pipeline/run.mjs --fixture

# 2. Regenerate Train-3 Stage-1 Pareto sweep and Stage-2 LOFO report (0 LLM calls)
node --import tsx dialectical-pipeline/selection/evaluate-extraction-coverage.mjs --output-dir dialectical-pipeline/artifacts/train-pareto-v2

# 3. Regenerate frozen Train-3 policies and cross-domain blind OOD report (uses cached graphs/hotspots, 0 LLM calls)
node --import tsx dialectical-pipeline/artifacts/scripts/run-blind-ood-eval.mjs

# 4. Regenerate same-domain 2-group blind evaluation report (uses cached graphs/hotspots, 0 LLM calls)
node --import tsx dialectical-pipeline/artifacts/scripts/run-same-domain-eval.mjs

# 5. Replay general chatbot control-group evaluation (uses cached generations/point-scores, 0 LLM calls)
node --import tsx dialectical-pipeline/experiments/chatbot-control/run-chatbot-control.mjs --replay-only

# 6. Replay multi-turn follow-up Depth-1/2/3 re-evaluation across all arms (0 LLM calls)
node --import tsx dialectical-pipeline/experiments/multiturn-depth/run-multiturn-depth-eval.mjs
```
