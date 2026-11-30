# Non-Educational Negotiation Background Training Materials

This corpus is organized by independent negotiation family. Pass 1 verified real negotiation sessions, pre-meeting source catalogs, and evidence coverage; Pass 2 closely reviewed pre-meeting primary documents scoped to one or two concrete topics, retaining direct evidence and one-hop supporting links. Every background text carries source URLs, page/section locators, timestamps, visibility basis, and role purpose. [Industry Screening](industry-screen.md) · [International Screening](international-screen.md) · [Labor Screening](labor-screen.md) · [Technology Screening](technology-screen.md)

## Prepared Cases

| Session | Core Topics | Direct + 1-Hop | English Words |
| --- | --- | ---: | ---: |
| [FDA PDUFA VII, 2021-01-27](industry-fda-pdufa7-finance/README.md) | User-fee structure, staffing, and resource planning | 7 + 3 | 1,692 |
| [EPA Inorganic Byproducts CDR, 2017-09-13 to 14](industry-epa-cdr-byproducts/README.md) | Reporting obligations and regulatory alternatives | 7 + 3 | 1,704 |
| [BIA Osage Mineral Leasing, 2013-03-13](industry-bia-osage-minerals/README.md) | Minerals Council proposals and producer objections | 8 + 2 | 1,678 |
| [UNFCCC Kyoto COP 3 Opening, 1997-12-01](international-kyoto-climate/README.md) | Commitment scope and differentiation proposals | 8 + 2 | 1,728 |
| [U.S.–Panama Canal Treaty Talks, 1977-03-13](international-panama-canal/README.md) | Canal transition and treaty governance | 5 + 4 | 1,586 |
| [Port St. Lucie Municipal Labor, 2026-02-02](labor-port-st-lucie-representation/README.md) | Bargaining representation and contract ratification | 4 + 6 | 1,686 |
| [Spokane County Labor, 2022-03-30](labor-spokane-county-payroll/README.md) | Pay cycle conversion and economic terms | 4 + 7 | 1,743 |
| [W3C WCAG 3 Conformance, 2024-09-24](standards-w3c-wcag3/README.md) | Conformance models and evaluation scope | 7 + 3 | 1,745 |
| **Total** | **8 Independent Families** | **50 + 30** | **13,562** |

Panama and Spokane had archival primary copies indexed in earlier repository folders; this pack standardizes pre-meeting provenance and machine-readable metadata. Keep earlier artifacts and these packs within the same family ID to prevent cross-split leakage.

## File Conventions

- `case.json` records session metadata, scoped topics, role view, and provenance links (`linkedFrom` for one-hop documents).
- `before/*.txt` contains model-facing background texts (`textForm` separates verbatim excerpts from source-grounded English briefs while preserving original speaker attribution and citations).
- `target-metadata.json` stores only the official session date, record type, publisher, and catalog link—post-meeting records remain excluded from model inputs.

Role views include only archival records demonstrably distributed to the party before the session cutoff or publicly available prior to that date.

## Export & Validation

Each prepared batch enforces 8–15 independent cases, with 5–25 documents and 1,500–8,000 English words per case inside `before/` (counting alphabetic words with apostrophes/hyphens only, excluding metadata).

```powershell
node training_materials/fwb-expanded/prepare.mjs
node training_materials/fwb-expanded/prepare.mjs --out NEW_OUTPUT_DIR --model MODEL
```

- [Source Supervision](prepared/source-supervision.jsonl)
- [Three-Arm Input Manifest](prepared/manifest.json)
- [Count & Snapshot Audit](prepared/audit.json)
