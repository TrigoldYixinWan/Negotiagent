# Multi-Turn Depth-2 F-beta (F0.5@D2, F1@D2, F2@D2) Summary

- Source: `dialectical-pipeline/artifacts/multiturn-depth/multiturn-depth-report.json` (`full_with_citations:standard`)
- Formula: `F_beta(P, R) = (1 + beta^2) * P * R / (beta^2 * P + R)` at Depth 2 (`weightedRecall`, `precision`)
- `Ours / GPT-6.2-Sol (long_context_default)` F2@D2 ratio range: **2.01x-10.34x** (macro-PR) | **1.91x-8.69x** (per-case macro average)

## Slice: `labor2`

| Arm | Prec (D2) | wRec (D2) | Macro-PR F0.5@D2 | Macro-PR F1@D2 | Macro-PR F2@D2 | Per-Case F0.5@D2 | Per-Case F1@D2 (Report) | Per-Case F2@D2 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `stage1_pareto_knee` | 0.0440 | 0.2778 | 0.0529 | 0.0760 | 0.1347 | 0.0529 | 0.0760 | 0.1345 |
| `chatbot:long_context_default` | 0.1548 | 0.0926 | 0.1365 | 0.1159 | 0.1007 | 0.1360 | 0.1154 | 0.1005 |
| `chatbot:long_context_matched4` | 0.2500 | 0.0926 | 0.1866 | 0.1351 | 0.1059 | 0.1848 | 0.1341 | 0.1056 |
| `chatbot:hybrid_rag_matched4` | 0.1250 | 0.0556 | 0.1000 | 0.0770 | 0.0625 | 0.1000 | 0.0769 | 0.0625 |
| `dialectical:raw_retrieval` | 0.3750 | 0.1296 | 0.2720 | 0.1926 | 0.1491 | 0.2695 | 0.1912 | 0.1487 |
| `dialectical:graph_only_purified` | 0.3250 | 0.1852 | 0.2824 | 0.2359 | 0.2026 | 0.3568 | 0.2498 | 0.1923 |

## Slice: `blindOod2`

| Arm | Prec (D2) | wRec (D2) | Macro-PR F0.5@D2 | Macro-PR F1@D2 | Macro-PR F2@D2 | Per-Case F0.5@D2 | Per-Case F1@D2 (Report) | Per-Case F2@D2 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `stage1_pareto_knee` | 0.0983 | 0.5763 | 0.1178 | 0.1680 | 0.2922 | 0.1129 | 0.1463 | 0.2176 |
| `chatbot:long_context_default` | 0.1666 | 0.0225 | 0.0730 | 0.0396 | 0.0272 | 0.0729 | 0.0396 | 0.0271 |
| `chatbot:long_context_matched4` | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 |
| `chatbot:hybrid_rag_matched4` | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 | 0.0000 |
| `dialectical:raw_retrieval` | 0.3750 | 0.1653 | 0.2991 | 0.2295 | 0.1861 | 0.2108 | 0.1746 | 0.1663 |
| `dialectical:graph_only_purified` | 0.5000 | 0.2536 | 0.4186 | 0.3365 | 0.2813 | 0.2749 | 0.2291 | 0.2354 |

## Slice: `all6Combined`

| Arm | Prec (D2) | wRec (D2) | Macro-PR F0.5@D2 | Macro-PR F1@D2 | Macro-PR F2@D2 | Per-Case F0.5@D2 | Per-Case F1@D2 (Report) | Per-Case F2@D2 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `stage1_pareto_knee` | 0.0954 | 0.4055 | 0.1126 | 0.1545 | 0.2457 | 0.1087 | 0.1397 | 0.2057 |
| `chatbot:long_context_default` | 0.1310 | 0.0440 | 0.0939 | 0.0659 | 0.0507 | 0.0842 | 0.0608 | 0.0492 |
| `chatbot:long_context_matched4` | 0.1250 | 0.0365 | 0.0842 | 0.0565 | 0.0425 | 0.0799 | 0.0546 | 0.0420 |
| `chatbot:hybrid_rag_matched4` | 0.0833 | 0.0242 | 0.0560 | 0.0375 | 0.0282 | 0.0516 | 0.0356 | 0.0277 |
| `dialectical:raw_retrieval` | 0.3333 | 0.1062 | 0.2335 | 0.1611 | 0.1230 | 0.1878 | 0.1362 | 0.1147 |
| `dialectical:graph_only_purified` | 0.4167 | 0.1481 | 0.3058 | 0.2185 | 0.1700 | 0.2099 | 0.1665 | 0.1546 |

