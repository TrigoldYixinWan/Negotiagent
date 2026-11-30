# Progressive Multi-Turn Follow-Up Recall (Depth-1 / Depth-2 / Depth-3) Re-Evaluation

- **Generated At**: 2026-11-30T04:26:40.750Z
- **Retraining / LLM Calls**: **0** (deterministic zero-retraining re-evaluation over frozen Stage-1/Stage-2 cards and cached `gpt-6.2-sol` chatbot outputs)
- **Sealed Splits Touched**: None (`kyoto` dev and `panama` test excluded)

## Metric Definition

For each frozen AFTER-transcript hotspot `h` (`T1`), adjacent turns on the **same topic** (stopping at section boundaries or topic shifts) form `T2` and `T3`. At depth `k`, only **novel BEFORE-reachable delta terms** (`SalientTerms(Tk) \ Union_{j<k} SalientTerms(Tj) ∩ BEFORE`) count so repeating `T1` terms cannot game deeper turns. If the transcript shifts topics (no same-topic `Tk`), the hotspot remains eligible at depth `k`; otherwise the grounded item must also cover the incremental follow-up keywords.

## Transcript Multi-Turn Thread Coverage

| Case | Transcript Turns | Hotspots | Stayed On-Topic >=2 Turns (`Depth-2`) | Stayed On-Topic 3 Turns (`Depth-3`) | Mean `beforeDelta` Terms (`D2` / `D3`) |
| --- | ---: | ---: | ---: | ---: | --- |
| Osage (`osage`) | 1249 | 60 | 23 (38%) | 12 (20%) | 2.7391 / 3.25 |
| EPA (`epa`) | 256 | 24 | 20 (83%) | 16 (67%) | 11.05 / 8.3125 |
| Port St. Lucie (`port`) | 58 | 12 | 4 (33%) | 3 (25%) | 10.75 / 8 |
| W3C AGWG (`w3c`) | 597 | 36 | 16 (44%) | 10 (28%) | 3.25 / 3.9 |
| FDA PDUFA7 (`fda`) | 4 | 3 | 2 (67%) | 0 (0%) | 7 / — |
| Spokane (`spokane`) | 90 | 12 | 11 (92%) | 11 (92%) | 7.1818 / 5.1818 |

### Train-3 (Osage, EPA, Port St. Lucie — Beam LOFO / Control) (`full_with_citations`, `standard` gate)

| Arm | D1 wRec | D2 wRec | D3 wRec | D2 Retention | D3 Retention | D1 F1 | D2 F1 | D3 F1 | Multi-Turn D2 Survival |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| stage1_pareto_knee | 46.4% | 36.5% | 26.8% | 78.7% | 57.7% | **0.2215** | **0.1668** | **0.1201** | 44.6% |
| dialectical:graph_only_purified | 17.5% | 10.2% | 10.2% | 58.5% | 58.5% | **0.2793** | **0.1570** | **0.1570** | 0.0% |
| dialectical:graph_only_linguistic | 14.8% | 9.8% | 9.8% | 66.2% | 66.2% | **0.2357** | **0.1499** | **0.1499** | 0.0% |
| dialectical:raw_retrieval | 12.1% | 6.5% | 6.5% | 54.0% | 54.0% | **0.1989** | **0.1048** | **0.1048** | 0.0% |
| dialectical:graph_plus_raw | 11.4% | 6.1% | 6.1% | 53.3% | 53.3% | **0.1862** | **0.0961** | **0.0961** | 0.0% |
| chatbot:long_context_default | 3.6% | 3.6% | 3.6% | 100.0% | 100.0% | **0.0508** | **0.0508** | **0.0508** | 100.0% |
| chatbot:long_context_matched4 | 3.6% | 3.6% | 3.6% | 100.0% | 100.0% | **0.0580** | **0.0580** | **0.0580** | — |
| chatbot:hybrid_rag_matched4 | 1.1% | 1.1% | 0.0% | 100.0% | 0.0% | **0.0199** | **0.0199** | **0.0000** | 100.0% |

### Train-3 Strict Text-Only Fair Sensitivity Check (`text_only`, `standard` gate)

| Arm | D1 wRec | D2 wRec | D3 wRec | D2 Retention | D3 Retention | D1 F1 | D2 F1 | D3 F1 | Multi-Turn D2 Survival |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| stage1_pareto_knee | 46.4% | 36.5% | 26.8% | 78.7% | 57.7% | **0.2215** | **0.1668** | **0.1201** | 44.6% |
| dialectical:graph_only_purified | 17.5% | 10.2% | 10.2% | 58.5% | 58.5% | **0.2793** | **0.1570** | **0.1570** | 0.0% |
| dialectical:graph_only_linguistic | 14.8% | 9.8% | 9.8% | 66.2% | 66.2% | **0.2357** | **0.1499** | **0.1499** | 0.0% |
| dialectical:raw_retrieval | 12.1% | 6.5% | 6.5% | 54.0% | 54.0% | **0.1989** | **0.1048** | **0.1048** | 0.0% |
| dialectical:graph_plus_raw | 11.4% | 6.1% | 6.1% | 53.3% | 53.3% | **0.1862** | **0.0961** | **0.0961** | 0.0% |
| chatbot:long_context_default | 3.6% | 2.5% | 2.5% | 68.6% | 68.6% | **0.0508** | **0.0325** | **0.0325** | 0.0% |
| chatbot:long_context_matched4 | 3.6% | 3.6% | 3.6% | 100.0% | 100.0% | **0.0580** | **0.0580** | **0.0580** | — |
| chatbot:hybrid_rag_matched4 | 1.1% | 1.1% | 0.0% | 100.0% | 0.0% | **0.0199** | **0.0199** | **0.0000** | 100.0% |

### Cross-Domain Blind OOD (W3C AGWG, FDA PDUFA7 — Frozen Zero-Shot / Control) (`full_with_citations`, `standard` gate)

| Arm | D1 wRec | D2 wRec | D3 wRec | D2 Retention | D3 Retention | D1 F1 | D2 F1 | D3 F1 | Multi-Turn D2 Survival |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| stage1_pareto_knee | 66.6% | 57.6% | 54.8% | 86.5% | 82.3% | **0.1966** | **0.1463** | **0.1298** | 68.2% |
| dialectical:graph_only_purified | 25.4% | 25.4% | 25.4% | 100.0% | 100.0% | **0.2291** | **0.2291** | **0.2291** | 100.0% |
| dialectical:graph_plus_raw | 18.8% | 18.2% | 18.2% | 97.0% | 97.0% | **0.2077** | **0.1998** | **0.1998** | 50.0% |
| dialectical:graph_only_linguistic | 22.6% | 22.6% | 22.6% | 100.0% | 100.0% | **0.1785** | **0.1785** | **0.1785** | 100.0% |
| dialectical:raw_retrieval | 16.5% | 16.5% | 16.5% | 100.0% | 100.0% | **0.1746** | **0.1746** | **0.1746** | 100.0% |
| chatbot:long_context_default | 2.3% | 2.3% | 2.3% | 100.0% | 100.0% | **0.0396** | **0.0396** | **0.0396** | 100.0% |
| chatbot:long_context_matched4 | 0.0% | 0.0% | 0.0% | — | — | **0.0000** | **0.0000** | **0.0000** | — |
| chatbot:hybrid_rag_matched4 | 0.0% | 0.0% | 0.0% | — | — | **0.0000** | **0.0000** | **0.0000** | — |

### Same-Domain Public-Sector Labor (Port St. Lucie, Spokane — 2-Fold CV / Control) (`full_with_citations`, `standard` gate)

| Arm | D1 wRec | D2 wRec | D3 wRec | D2 Retention | D3 Retention | D1 F1 | D2 F1 | D3 F1 | Multi-Turn D2 Survival |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| stage1_pareto_knee | 33.3% | 27.8% | 18.5% | 83.3% | 55.5% | **0.0875** | **0.0760** | **0.0535** | 66.7% |
| dialectical:graph_only_purified | 18.5% | 18.5% | 14.8% | 100.0% | 80.0% | **0.2273** | **0.2273** | **0.1702** | 100.0% |
| dialectical:graph_only_linguistic | 16.7% | 16.7% | 13.0% | 100.0% | 77.7% | **0.2030** | **0.2030** | **0.1459** | 100.0% |
| dialectical:raw_retrieval | 13.0% | 13.0% | 13.0% | 100.0% | 100.0% | **0.1912** | **0.1912** | **0.1912** | 100.0% |
| dialectical:graph_plus_raw | 13.0% | 13.0% | 13.0% | 100.0% | 100.0% | **0.1912** | **0.1912** | **0.1912** | 100.0% |
| chatbot:long_context_default | 14.8% | 9.3% | 9.3% | 62.5% | 62.5% | **0.1822** | **0.1154** | **0.1154** | 50.0% |
| chatbot:long_context_matched4 | 9.3% | 9.3% | 9.3% | 100.0% | 100.0% | **0.1341** | **0.1341** | **0.1341** | 100.0% |
| chatbot:hybrid_rag_matched4 | 5.6% | 5.6% | 5.6% | 100.0% | 100.0% | **0.0769** | **0.0769** | **0.0769** | 100.0% |

### Multi-Turn Dense Subset (Osage, Port St. Lucie, W3C, Spokane) (`full_with_citations`, `standard` gate)

| Arm | D1 wRec | D2 wRec | D3 wRec | D2 Retention | D3 Retention | D1 F1 | D2 F1 | D3 F1 | Multi-Turn D2 Survival |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| stage1_pareto_knee | 39.0% | 29.0% | 22.4% | 74.3% | 57.5% | **0.1897** | **0.1363** | **0.1128** | 39.1% |
| dialectical:graph_only_purified | 11.8% | 10.7% | 8.8% | 89.9% | 74.2% | **0.1891** | **0.1670** | **0.1384** | 66.7% |
| dialectical:graph_only_linguistic | 11.0% | 9.8% | 7.9% | 89.0% | 72.1% | **0.1734** | **0.1513** | **0.1227** | 66.7% |
| dialectical:raw_retrieval | 9.2% | 8.0% | 8.0% | 86.9% | 86.9% | **0.1449** | **0.1227** | **0.1227** | 66.7% |
| dialectical:graph_plus_raw | 9.8% | 8.5% | 8.5% | 86.6% | 86.6% | **0.1518** | **0.1288** | **0.1288** | 50.0% |
| chatbot:long_context_default | 8.5% | 5.8% | 5.8% | 67.4% | 67.4% | **0.1109** | **0.0775** | **0.0775** | 75.0% |
| chatbot:long_context_matched4 | 4.6% | 4.6% | 4.6% | 100.0% | 100.0% | **0.0670** | **0.0670** | **0.0670** | 100.0% |
| chatbot:hybrid_rag_matched4 | 2.8% | 2.8% | 2.8% | 100.0% | 100.0% | **0.0384** | **0.0384** | **0.0384** | 100.0% |

## Sample Extracted Multi-Turn Chains

- **Osage (`h003`, weight 3)**: §226.5 deemed sufficient to keep existing leases outside the new 20% rate
  - Depth-2 delta terms (2): `follow, issu`
  - Depth-3 delta terms (2): `change, provid`
- **EPA (`h003`, weight 3)**: Burn-as-fuel exemption guidance leaves power-only combustion of mixtures unresolved
  - Depth-2 delta terms (17): `act, control, data, determin, environmental, facility, inform, local, material, permit`
  - Depth-3 delta terms (5): `describ, product, provid, relevant, soil`
- **Port St. Lucie (`h001`, weight 3)**: 10% wage-freeze catch-up and City opposition to retroactive pay
  - Depth-2 delta terms (16): `agree, bargain, bas, civilian, collect, cost, employe, employee, find, inform`
  - Depth-3 delta terms (14): `administr, benefit, board, concern, establish, fund, giv, law, legal, meet`
- **W3C AGWG (`h003`, weight 3)**: N/A credit can reward removing videos instead of captioning them
  - Depth-2 delta terms (2): `1, giv`
  - Depth-3 delta terms (5): `acces, accessibility, exist, site, test`
- **FDA PDUFA7 (`h001`, weight 3)**: Tentative agreement on strategic hiring and retention within annual revenue setting
  - Depth-2 delta terms (7): `address, estimat, fee, increase, negotiat, start, vii`
- **Spokane (`h001`, weight 3)**: Lag pay in exchange for a retention incentive rejected
  - Depth-2 delta terms (10): `15, 4, 5, 8, cash, hour, legal, limit, place, shift`
  - Depth-3 delta terms (2): `23, check`

