# General Chatbot Control-Group Experiment Report

- **Generated At**: 2026-11-30T03:42:00.704Z
- **Generator Model**: `gpt-6.2-sol`
- **Independent Transcript Scorer Model**: `gpt-6.2-sol`
- **Hotspot Source**: `frozen_data`
- **Cases Evaluated**: Osage (`osage`, 60 hotspots), EPA (`epa`, 24 hotspots), Port St. Lucie (`port`, 12 hotspots), W3C AGWG (`w3c`, 36 hotspots), FDA PDUFA7 (`fda`, 3 hotspots), Spokane (`spokane`, 12 hotspots)
- **Sealed Splits Touched**: None (`kyoto` dev and `panama` test excluded and hard-blocked)

## Experiment Setup

Each general chatbot profile receives the exact same sealed BEFORE documents and preparation goal used by the dialectical pipeline (`src/core/negotiation-chatbot-baselines.mjs`), and is graded against the same independently extracted AFTER-transcript hotspots under `scoreAnchoredPointsAgainstHotspots` + `scorePreparationDiagnostics`.

| Profile ID | Mode | Prompt & Budget Parity Design |
| --- | --- | --- |
| `long_context_default` | `chatbot_long_context` | Chatbot Long-Context (Unconstrained Count, <=3500B) |
| `long_context_matched4` | `chatbot_long_context` | Chatbot Long-Context (Matched 4-Point Budget, <=3500B) |
| `hybrid_rag_matched4` | `chatbot_hybrid_rag` | Chatbot Hybrid RAG (Top-12 Passages, Matched 4-Point Budget, <=3500B) |

### Overall Macro (All 6 Non-Sealed Cases)

| Arm | Pts/Cards | Bytes | Plain Rec | Weighted Rec | Precision | F1 | Faithfulness | Actionable |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Chatbot `long_context_default` | 7.00 | 1596 | 5.8% | 6.3% | 0.1587 | **0.0830** | 0.5099 | 0.9762 |
| Chatbot `long_context_matched4` | 4.00 | 1353 | 3.5% | 3.6% | 0.1250 | **0.0546** | 0.3750 | 1.0000 |
| Chatbot `hybrid_rag_matched4` | 3.83 | 1186 | 2.1% | 2.4% | 0.0833 | **0.0356** | 0.5833 | 1.0000 |

### Train-3 Slice (Osage, EPA, Port St. Lucie)

| Arm | Pts/Cards | Bytes | Plain Rec | Weighted Rec | Precision | F1 | Faithfulness | Actionable |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Chatbot `long_context_default` | 7.33 | 1667 | 4.2% | 3.6% | 0.0953 | **0.0508** | 0.4643 | 0.9524 |
| Chatbot `long_context_matched4` | 4.00 | 1366 | 4.2% | 3.6% | 0.1667 | **0.0580** | 0.4167 | 1.0000 |
| Chatbot `hybrid_rag_matched4` | 3.67 | 1209 | 1.4% | 1.1% | 0.0833 | **0.0199** | 0.5000 | 1.0000 |
| Dialectical `graph_only_purified` (Beam LOFO) | 4 | 1984 | 15.6% | 17.5% | 0.8333 | **0.2793** | 0.6250 | — |
| Dialectical `raw_retrieval` (Beam LOFO) | 4 | 2006 | 11.4% | 12.1% | 0.6667 | **0.1989** | 0.6250 | — |

### Cross-Domain Blind OOD Slice (W3C AGWG, FDA PDUFA7)

| Arm | Pts/Cards | Bytes | Plain Rec | Weighted Rec | Precision | F1 | Faithfulness | Actionable |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Chatbot `long_context_default` | 7.00 | 1575 | 2.8% | 2.3% | 0.1666 | **0.0396** | 0.4166 | 1.0000 |
| Chatbot `long_context_matched4` | 4.00 | 1361 | 0.0% | 0.0% | 0.0000 | **0.0000** | 0.1250 | 1.0000 |
| Chatbot `hybrid_rag_matched4` | 4.00 | 1145 | 0.0% | 0.0% | 0.0000 | **0.0000** | 0.5000 | 1.0000 |
| Dialectical `graph_only_purified` (Frozen Zero-Shot Beam) | 4 | 2080 | 20.8% | 25.4% | 0.5000 | **0.2291** | 0.5000 | — |
| Dialectical `raw_retrieval` (Frozen Zero-Shot Beam) | 4 | 2086 | 19.4% | 16.5% | 0.3750 | **0.1746** | 0.5000 | — |

### Same-Domain Public-Sector Labor Slice (Port St. Lucie, Spokane)

| Arm | Pts/Cards | Bytes | Plain Rec | Weighted Rec | Precision | F1 | Faithfulness | Actionable |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Chatbot `long_context_default` | 6.50 | 1555 | 12.5% | 14.8% | 0.2381 | **0.1822** | 0.8452 | 1.0000 |
| Chatbot `long_context_matched4` | 4.00 | 1309 | 8.3% | 9.3% | 0.2500 | **0.1341** | 0.7500 | 1.0000 |
| Chatbot `hybrid_rag_matched4` | 3.50 | 1142 | 4.2% | 5.6% | 0.1250 | **0.0769** | 1.0000 | 1.0000 |
| Dialectical `graph_only_purified` (2-Fold CV Beam) | 4 | 2643 | 20.8% | 18.5% | 0.3250 | **0.2274** | 0.5962 | — |

## Per-Case Chatbot Control Results

| Case | Profile | Status | Pts | Bytes | Invalid Cites | Grounded Matched | Weighted Rec | Precision | F1 | Ungrounded Semantic F1 | Faithfulness |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Osage | `long_context_default` | completed | 8 | 1772 | 0 | 0/60 | 0.0% | 0.0000 | **0.0000** | 0.1568 | 0.2500 |
| Osage | `long_context_matched4` | completed | 4 | 1399 | 0 | 0/60 | 0.0% | 0.0000 | **0.0000** | 0.1988 | 0.0000 |
| Osage | `hybrid_rag_matched4` | completed | 4 | 1092 | 0 | 0/60 | 0.0% | 0.0000 | **0.0000** | 0.1028 | 0.0000 |
| EPA | `long_context_default` | completed | 7 | 1544 | 0 | 1/24 | 3.4% | 0.1429 | **0.0548** | 0.1858 | 0.2857 |
| EPA | `long_context_matched4` | completed | 4 | 1382 | 0 | 1/24 | 3.4% | 0.2500 | **0.0597** | 0.3380 | 0.5000 |
| EPA | `hybrid_rag_matched4` | completed | 4 | 1448 | 0 | 1/24 | 3.4% | 0.2500 | **0.0597** | 0.2049 | 0.5000 |
| Port St. Lucie | `long_context_default` | completed | 7 | 1684 | 0 | 1/12 | 7.4% | 0.1429 | **0.0976** | 0.0976 | 0.8571 |
| Port St. Lucie | `long_context_matched4` | completed | 4 | 1318 | 0 | 1/12 | 7.4% | 0.2500 | **0.1143** | 0.1143 | 0.7500 |
| Port St. Lucie | `hybrid_rag_matched4` | completed | 3 | 1088 | 0 | 0/12 | 0.0% | 0.0000 | **0.0000** | 0.0000 | 1.0000 |
| W3C AGWG | `long_context_default` | completed | 6 | 1695 | 0 | 2/36 | 4.5% | 0.3333 | **0.0792** | 0.2321 | 0.3333 |
| W3C AGWG | `long_context_matched4` | completed | 4 | 1394 | 0 | 0/36 | 0.0% | 0.0000 | **0.0000** | 0.1424 | 0.0000 |
| W3C AGWG | `hybrid_rag_matched4` | completed | 4 | 1145 | 0 | 0/36 | 0.0% | 0.0000 | **0.0000** | 0.0000 | 0.2500 |
| FDA PDUFA7 | `long_context_default` | completed | 8 | 1455 | 0 | 0/3 | 0.0% | 0.0000 | **0.0000** | 0.1739 | 0.5000 |
| FDA PDUFA7 | `long_context_matched4` | completed | 4 | 1327 | 0 | 0/3 | 0.0% | 0.0000 | **0.0000** | 0.5882 | 0.2500 |
| FDA PDUFA7 | `hybrid_rag_matched4` | completed | 4 | 1144 | 0 | 0/3 | 0.0% | 0.0000 | **0.0000** | 0.0000 | 0.7500 |
| Spokane | `long_context_default` | completed | 6 | 1425 | 0 | 2/12 | 22.2% | 0.3333 | **0.2667** | 0.4000 | 0.8333 |
| Spokane | `long_context_matched4` | completed | 4 | 1300 | 0 | 1/12 | 11.1% | 0.2500 | **0.1538** | 0.4615 | 0.7500 |
| Spokane | `hybrid_rag_matched4` | completed | 4 | 1196 | 0 | 1/12 | 11.1% | 0.2500 | **0.1538** | 0.3077 | 1.0000 |

