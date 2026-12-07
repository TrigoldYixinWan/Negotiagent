# Plan A Leave-One-Family-Out (LOFO CV) & Local Decision Error Benchmark Report

- Candidate Digest: `78753407393297520a71b5911a79494c61ee6e6220f3095751812c38d6b0562a` | Seed `1` | Held-Out Eval Runs `evaluationRuns = 0`
- Dev Readiness Gate (`devReadinessGate`): **FAILED** (`lofoBeatsPlanB=false`, `allHeldOutPositive=true`, `lofoRelevantRateBeatsPlanB=false`, `boundedGeneralizationGap=false`)

## 1. Controlled Comparison Under Identical Candidates, Rewards & Budgets (Macro Mean)

| Method & Split | Mean Reward | Raw F1 | Weighted Recall | Grounded Relevant Rate |
| --- | ---: | ---: | ---: | ---: |
| Plan B (Training-Free Baseline) | 0.6375 | 0.0557 | 0.0418 | 0.3670 |
| Legacy REINFORCE · In-Sample | 1.0756 | 0.0827 | 0.0588 | 0.3706 |
| Legacy REINFORCE · **LOFO CV** | 0.6203 | 0.0380 | 0.0249 | 0.3282 |
| L2S + Greedy · In-Sample | 0.9327 | 0.0665 | 0.0464 | 0.3091 |
| L2S + Greedy · **LOFO CV** | 0.4548 | 0.0209 | 0.0125 | 0.2222 |
| L2S + Beam-4 · In-Sample | 0.7166 | 0.0470 | 0.0295 | 0.2750 |
| **L2S + Beam-4 · LOFO CV** | **0.4548** | 0.0209 | 0.0125 | 0.2222 |

## 2. Per-Case LOFO CV Held-Out Trace Comparison

| Case | Method | Selected Bundles | Expansions | Reward | Raw F1 | Weighted Recall | Grounded Relevant | Local Total Regret |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| bia-osage-minerals-2013-03-13 | Plan B | B000001, B000005, B000004, B000007 | 4 | 0.6044 | 0.0306 | 0.0207 | 0.1176 | — |
| bia-osage-minerals-2013-03-13 | Legacy REINFORCE LOFO | B000011, B000002, B000005, B000001 | 4 | 0.6819 | 0.0326 | 0.0207 | 0.0769 | 0.6622 |
| bia-osage-minerals-2013-03-13 | L2S Greedy LOFO | B000002, B000005, B000001, B000007 | 3 | 0.6297 | 0.0316 | 0.0207 | 0.0667 | 1.1345 |
| bia-osage-minerals-2013-03-13 | **L2S Beam-4 LOFO** | **B000002, B000005, B000001, B000007** | 2 | **0.6297** | 0.0316 | 0.0207 | 0.0667 | 0.7594 |
| epa-cdr-byproducts-2017-09-13 | Plan B | B000000, B000001, B000002, B000025 | 4 | 0.9535 | 0.0899 | 0.0678 | 0.7333 | — |
| epa-cdr-byproducts-2017-09-13 | Legacy REINFORCE LOFO | B000002 | 0 | 0.6950 | 0.0312 | 0.0169 | 0.6000 | 1.6321 |
| epa-cdr-byproducts-2017-09-13 | L2S Greedy LOFO | B000002 | 4 | 0.6950 | 0.0312 | 0.0169 | 0.6000 | 2.5215 |
| epa-cdr-byproducts-2017-09-13 | **L2S Beam-4 LOFO** | **B000002** | 0 | **0.6950** | 0.0312 | 0.0169 | 0.6000 | 1.6321 |
| port-st-lucie-local298-feb2-2026 | Plan B | B000004, B000010, B000006 | 4 | 0.3547 | 0.0465 | 0.0370 | 0.2500 | — |
| port-st-lucie-local298-feb2-2026 | Legacy REINFORCE LOFO | B000010, B000011 | 2 | 0.4841 | 0.0500 | 0.0370 | 0.3077 | 2.4453 |
| port-st-lucie-local298-feb2-2026 | L2S Greedy LOFO | B000011, B000004, B000006 | 4 | 0.0397 | 0.0000 | 0.0000 | 0.0000 | 2.0023 |
| port-st-lucie-local298-feb2-2026 | **L2S Beam-4 LOFO** | **B000011, B000004, B000006** | 4 | **0.0397** | 0.0000 | 0.0000 | 0.0000 | 2.0023 |

## 3. Budgeted Bounded Oracle Search & Per-Decision Local Error Audit

### bia-osage-minerals-2013-03-13
- Bounded-search optimal reachable sequence (beam=20/5, unique evals=731): **1.9651** `[B000004, B000020, B000021]` (expansions `[B000001, B000009, B000018]`); by card count: k=1: 1.3441 [B000004]; k=2: 1.6735 [B000004,B000021]; k=3: 1.9651 [B000004,B000020,B000021]; k=4: 1.7049 [B000004,B000020,B000021,B000002]

### epa-cdr-byproducts-2017-09-13
- Bounded-search optimal reachable sequence (beam=20/5, unique evals=891): **2.4637** `[B000001, B000005, B000063, B000011]` (expansions `[B000000, B000055, B000050, B000016]`); by card count: k=1: 1.3308 [B000001]; k=2: 1.8587 [B000001,B000063]; k=3: 2.2125 [B000001,B000011,B000063]; k=4: 2.4637 [B000001,B000005,B000063,B000011]

### port-st-lucie-local298-feb2-2026
- Bounded-search optimal reachable sequence (beam=20/5, unique evals=1276): **1.5345** `[B000022, B000036, B000010]` (expansions `[B000035, B000033, B000001, B000021]`); by card count: k=1: 0.8673 [B000022]; k=2: 1.3454 [B000022,B000036]; k=3: 1.5345 [B000022,B000036,B000010]; k=4: 1.3681 [B000010,B000022,B000036,B000081]

### L2S Greedy In-Sample Step-by-Step Decision Audit

| Case | Step | Chosen Action | Q(chosen) | Optimal Reachable Action | Q*(optimal) | Local Regret | Error Type |
| --- | ---: | --- | ---: | --- | ---: | ---: | --- |
| bia-osage-minerals-2013-03-13 | 1 | SELECT B000005 | 1.2991 | EXPAND B000001 | 1.3441 | 0.0450 | expansion_deficit |
| bia-osage-minerals-2013-03-13 | 2 | EXPAND B000002 | 1.2991 | STOP | 1.2991 | 0.0000 | optimal |
| bia-osage-minerals-2013-03-13 | 3 | EXPAND B000001 | 1.2991 | STOP | 1.2991 | 0.0000 | optimal |
| bia-osage-minerals-2013-03-13 | 4 | EXPAND B000004 | 1.2991 | EXPAND B000009 | 1.6494 | 0.3503 | wrong_expansion |
| bia-osage-minerals-2013-03-13 | 5 | EXPAND B000005 | 1.2991 | STOP | 1.2991 | 0.0000 | optimal |
| bia-osage-minerals-2013-03-13 | 6 | SELECT B000004 | 1.0494 | STOP | 1.2991 | 0.2498 | late_stop |
| bia-osage-minerals-2013-03-13 | 7 | SELECT B000002 | 0.8529 | STOP | 1.0494 | 0.1965 | late_stop |
| bia-osage-minerals-2013-03-13 | 8 | STOP | 0.8529 | STOP | 0.8529 | 0.0000 | optimal |
| epa-cdr-byproducts-2017-09-13 | 1 | SELECT B000002 | 1.4118 | EXPAND B000000 | 1.8334 | 0.4216 | expansion_deficit |
| epa-cdr-byproducts-2017-09-13 | 2 | EXPAND B000002 | 1.9055 | EXPAND B000000 | 1.9055 | 0.0000 | optimal |
| epa-cdr-byproducts-2017-09-13 | 3 | EXPAND B000011 | 1.9055 | SELECT B000001 | 1.9055 | 0.0000 | optimal |
| epa-cdr-byproducts-2017-09-13 | 4 | SELECT B000011 | 2.0915 | SELECT B000001 | 2.0915 | 0.0000 | optimal |
| epa-cdr-byproducts-2017-09-13 | 5 | EXPAND B000007 | 2.0915 | EXPAND B000055 | 2.1202 | 0.0288 | wrong_expansion |
| epa-cdr-byproducts-2017-09-13 | 6 | EXPAND B000008 | 2.0915 | EXPAND B000061 | 2.2500 | 0.1586 | wrong_expansion |
| epa-cdr-byproducts-2017-09-13 | 7 | SELECT B000001 | 2.0706 | SELECT B000019 | 2.0915 | 0.0208 | selection_ranking_error |
| epa-cdr-byproducts-2017-09-13 | 8 | STOP | 1.9055 | SELECT B000019 | 2.0706 | 0.1652 | premature_stop |
| port-st-lucie-local298-feb2-2026 | 1 | EXPAND B000010 | 0.6168 | EXPAND B000035 | 0.8650 | 0.2482 | wrong_expansion |
| port-st-lucie-local298-feb2-2026 | 2 | EXPAND B000011 | 0.6168 | EXPAND B000035 | 0.8650 | 0.2482 | wrong_expansion |
| port-st-lucie-local298-feb2-2026 | 3 | EXPAND B000003 | 0.6168 | EXPAND B000035 | 0.8650 | 0.2482 | wrong_expansion |
| port-st-lucie-local298-feb2-2026 | 4 | EXPAND B000008 | 0.6168 | SELECT B000010 | 0.6168 | 0.0000 | optimal |
| port-st-lucie-local298-feb2-2026 | 5 | SELECT B000004 | 0.4853 | SELECT B000010 | 0.6168 | 0.1315 | selection_ranking_error |
| port-st-lucie-local298-feb2-2026 | 6 | SELECT B000011 | 0.1619 | SELECT B000010 | 0.4853 | 0.3234 | selection_ranking_error |
| port-st-lucie-local298-feb2-2026 | 7 | SELECT B000006 | 0.0397 | STOP | 0.1619 | 0.1222 | late_stop |
| port-st-lucie-local298-feb2-2026 | 8 | STOP | 0.0397 | STOP | 0.0397 | 0.0000 | optimal |
