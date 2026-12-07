# Plan A Leave-One-Family-Out (LOFO CV) & Local Decision Error Benchmark Report

- Candidate Digest: `78753407393297520a71b5911a79494c61ee6e6220f3095751812c38d6b0562a` | Seed `1` | Held-Out Eval Runs `evaluationRuns = 0`
- Dev Readiness Gate (`devReadinessGate`): **PASSED** (`lofoBeatsPlanB=true`, `allHeldOutPositive=true`, `lofoRelevantRateBeatsPlanB=true`, `boundedGeneralizationGap=true`)

## 1. Controlled Comparison Under Identical Candidates, Rewards & Budgets (Macro Mean)

| Method & Split | Mean Reward | Raw F1 | Weighted Recall | Grounded Relevant Rate |
| --- | ---: | ---: | ---: | ---: |
| Plan B (Training-Free Baseline) | 0.3040 | 0.0557 | 0.0418 | 0.3670 |
| Legacy REINFORCE · In-Sample | 0.7221 | 0.0428 | 0.0249 | 0.4738 |
| Legacy REINFORCE · **LOFO CV** | 0.5570 | 0.0406 | 0.0249 | 0.4349 |
| L2S + Greedy · In-Sample | 0.7221 | 0.0428 | 0.0249 | 0.4738 |
| L2S + Greedy · **LOFO CV** | 0.5993 | 0.0413 | 0.0249 | 0.4208 |
| L2S + Beam-4 · In-Sample | 0.7221 | 0.0428 | 0.0249 | 0.4738 |
| **L2S + Beam-4 · LOFO CV** | **0.5993** | 0.0413 | 0.0249 | 0.4208 |

## 2. Per-Case LOFO CV Held-Out Trace Comparison

| Case | Method | Selected Bundles | Expansions | Reward | Raw F1 | Weighted Recall | Grounded Relevant | Local Total Regret |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| bia-osage-minerals-2013-03-13 | Plan B | B000001, B000005, B000004, B000007 | 4 | 0.3118 | 0.0306 | 0.0207 | 0.1176 | — |
| bia-osage-minerals-2013-03-13 | Legacy REINFORCE LOFO | B000005, B000001, B000002, B000004 | 2 | 0.4528 | 0.0316 | 0.0207 | 0.1333 | 0.7104 |
| bia-osage-minerals-2013-03-13 | L2S Greedy LOFO | B000005, B000002, B000001 | 4 | 0.5797 | 0.0337 | 0.0207 | 0.0909 | 0.6668 |
| bia-osage-minerals-2013-03-13 | **L2S Beam-4 LOFO** | **B000005, B000002, B000001** | 4 | **0.5797** | 0.0337 | 0.0207 | 0.0909 | 0.7502 |
| epa-cdr-byproducts-2017-09-13 | Plan B | B000000, B000001, B000002, B000025 | 4 | 0.4825 | 0.0899 | 0.0678 | 0.7333 | — |
| epa-cdr-byproducts-2017-09-13 | Legacy REINFORCE LOFO | B000002 | 0 | 0.7015 | 0.0312 | 0.0169 | 0.6000 | 0.6720 |
| epa-cdr-byproducts-2017-09-13 | L2S Greedy LOFO | B000002 | 4 | 0.7015 | 0.0312 | 0.0169 | 0.6000 | 0.8997 |
| epa-cdr-byproducts-2017-09-13 | **L2S Beam-4 LOFO** | **B000002** | 0 | **0.7015** | 0.0312 | 0.0169 | 0.6000 | 0.6720 |
| port-st-lucie-local298-feb2-2026 | Plan B | B000004, B000010, B000006 | 4 | 0.1176 | 0.0465 | 0.0370 | 0.2500 | — |
| port-st-lucie-local298-feb2-2026 | Legacy REINFORCE LOFO | B000010 | 2 | 0.5166 | 0.0588 | 0.0370 | 0.5714 | 0.6765 |
| port-st-lucie-local298-feb2-2026 | L2S Greedy LOFO | B000010 | 4 | 0.5166 | 0.0588 | 0.0370 | 0.5714 | 0.4735 |
| port-st-lucie-local298-feb2-2026 | **L2S Beam-4 LOFO** | **B000010** | 0 | **0.5166** | 0.0588 | 0.0370 | 0.5714 | 0.3562 |

## 3. Budgeted Bounded Oracle Search & Per-Decision Local Error Audit

### bia-osage-minerals-2013-03-13
- Bounded-search optimal reachable sequence (beam=20/5, unique evals=599): **1.1632** `[B000004]` (expansions `[B000005]`); by card count: k=1: 1.1632 [B000004]; k=2: 0.9375 [B000002,B000004]; k=3: 0.7311 [B000002,B000004,B000013]; k=4: 0.5545 [B000002,B000004,B000005,B000013]

### epa-cdr-byproducts-2017-09-13
- Bounded-search optimal reachable sequence (beam=20/5, unique evals=735): **1.3094** `[B000001, B000063, B000049, B000050]` (expansions `[B000000, B000055, B000050]`); by card count: k=1: 1.1366 [B000001]; k=2: 1.2590 [B000001,B000063]; k=3: 1.2999 [B000001,B000011,B000063]; k=4: 1.3094 [B000001,B000063,B000049,B000050]

### port-st-lucie-local298-feb2-2026
- Bounded-search optimal reachable sequence (beam=20/5, unique evals=1312): **0.8512** `[B000010, B000022, B000036]` (expansions `[B000082, B000084, B000067, B000014]`); by card count: k=1: 0.6744 [B000081]; k=2: 0.8158 [B000022,B000036]; k=3: 0.8512 [B000010,B000022,B000036]; k=4: 0.7074 [B000010,B000022,B000036,B000081]

### L2S Greedy In-Sample Step-by-Step Decision Audit

| Case | Step | Chosen Action | Q(chosen) | Optimal Reachable Action | Q*(optimal) | Local Regret | Error Type |
| --- | ---: | --- | ---: | --- | ---: | ---: | --- |
| bia-osage-minerals-2013-03-13 | 1 | EXPAND B000001 | 1.1632 | EXPAND B000001 | 1.1632 | 0.0000 | optimal |
| bia-osage-minerals-2013-03-13 | 2 | EXPAND B000004 | 1.1632 | SELECT B000004 | 1.1632 | 0.0000 | optimal |
| bia-osage-minerals-2013-03-13 | 3 | SELECT B000005 | 0.9483 | SELECT B000004 | 1.1632 | 0.2149 | selection_ranking_error |
| bia-osage-minerals-2013-03-13 | 4 | EXPAND B000002 | 0.9483 | EXPAND B000009 | 1.0317 | 0.0834 | wrong_expansion |
| bia-osage-minerals-2013-03-13 | 5 | EXPAND B000005 | 0.9483 | STOP | 0.9483 | 0.0000 | optimal |
| bia-osage-minerals-2013-03-13 | 6 | STOP | 0.9483 | STOP | 0.9483 | 0.0000 | optimal |
| epa-cdr-byproducts-2017-09-13 | 1 | SELECT B000002 | 0.9307 | EXPAND B000000 | 1.2085 | 0.2778 | expansion_deficit |
| epa-cdr-byproducts-2017-09-13 | 2 | EXPAND B000002 | 1.0956 | EXPAND B000000 | 1.0956 | 0.0000 | optimal |
| epa-cdr-byproducts-2017-09-13 | 3 | EXPAND B000011 | 1.0956 | SELECT B000001 | 1.0956 | 0.0000 | optimal |
| epa-cdr-byproducts-2017-09-13 | 4 | EXPAND B000007 | 1.0956 | SELECT B000001 | 1.0956 | 0.0000 | optimal |
| epa-cdr-byproducts-2017-09-13 | 5 | EXPAND B000008 | 1.0956 | EXPAND B000061 | 1.1462 | 0.0505 | wrong_expansion |
| epa-cdr-byproducts-2017-09-13 | 6 | STOP | 0.7015 | SELECT B000001 | 1.0956 | 0.3941 | premature_stop |
| port-st-lucie-local298-feb2-2026 | 1 | EXPAND B000011 | 0.5166 | EXPAND B000082 | 0.6744 | 0.1578 | wrong_expansion |
| port-st-lucie-local298-feb2-2026 | 2 | EXPAND B000010 | 0.5166 | EXPAND B000082 | 0.6744 | 0.1578 | wrong_expansion |
| port-st-lucie-local298-feb2-2026 | 3 | EXPAND B000003 | 0.5166 | EXPAND B000082 | 0.6744 | 0.1578 | wrong_expansion |
| port-st-lucie-local298-feb2-2026 | 4 | SELECT B000010 | 0.5166 | SELECT B000010 | 0.5166 | 0.0000 | optimal |
| port-st-lucie-local298-feb2-2026 | 5 | EXPAND B000007 | 0.5166 | STOP | 0.5166 | 0.0000 | optimal |
| port-st-lucie-local298-feb2-2026 | 6 | STOP | 0.5166 | STOP | 0.5166 | 0.0000 | optimal |
