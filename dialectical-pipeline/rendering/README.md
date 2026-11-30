# Decision Cards & Brief Rendering

This module converts selected evidence bundles into readable, source-verifiable pre-negotiation decision briefs. Each card pairs tension points, critical conditions, suggested moves, and source locations in one compact view without making model calls at render time.

## Files & Interfaces

| Interface | Purpose |
| --- | --- |
| [`buildDecisionCard`](decision-cards.mjs) | Takes `{snapshot, sources, bundle, maxQuoteChars}`, validates provenance, and returns an immutable card. |
| [`buildDecisionBrief`](decision-cards.mjs) | Takes `{snapshot, cards, maxCards, maxTextBytes}` and retains the maximal budget-compliant prefix in selection order. |
| [`decisionCardText`](decision-cards.mjs) | Generates canonical plain text used for byte budgeting and evaluation diagnostics. |
| [`renderDecisionBrief`](decision-cards.mjs) | Formats a brief in `{format: 'html' \| 'markdown' \| 'text'}` (default `html`). |

Upstream orchestration builds bundles from [Graph](../graph/README.md) endpoints and [Selection](../selection/README.md) orderings; legacy compatibility exports live in [`prepared-graph.ts`](../../lib/prepared-graph.ts).

## Input Contracts

- `snapshot` requires non-empty `caseId`, `snapshotId`, `roleId`, and non-negative integer `asOfTurn`. Each `{id, text}` document must satisfy matching scope constraints if annotated.
- `bundle` requires `id`, `topicId`, `snapshotId`, and `focus.anchors`, plus optional `ioa` classification, `status`, and aligned `actors`.
- `conditions` bind `{anchor, appliesTo: 'source' | 'target'}`; `moves` accept `verify` and `if_then` templates with verifiable baseline and trigger anchors.
- Every citation uses 0-based half-open `[start, end)` Unicode code-point offsets matching `quote` verbatim. Invalid offsets, duplicate sources, or scope mismatches throw immediately.

```js
import {
  buildDecisionCard,
  buildDecisionBrief,
  renderDecisionBrief,
} from './dialectical-pipeline/rendering/decision-cards.mjs';

const snapshot = { caseId: 'c1', snapshotId: 's1', roleId: 'buyer', asOfTurn: 2 };
const quote = 'Monday inspection.';
const sources = [{ id: 'd1', text: quote }];
const anchor = { documentId: 'd1', start: 0, end: [...quote].length, quote };
const card = buildDecisionCard({
  snapshot,
  sources,
  bundle: { id: 'b1', topicId: 'inspection', snapshotId: 's1', focus: { anchors: [anchor] } },
});
const brief = buildDecisionBrief({ snapshot, cards: [card] });
console.log(renderDecisionBrief(brief, { format: 'markdown' }));
```

## Information Structure & Design Choices

| Slot | Presentation & Constraints |
| --- | --- |
| `conflictFocus` | Summarizes party positions using short quotes or source hints (`Agreed Facts`, `Contested Facts`, `Convergent Norms`, `Divergent Norms`, `Agreement Undetermined`). |
| `criticalConditions` | Highlights conditions constraining source or target claims, or shows the evidence scope fallback. |
| `copilotMoves` | Presents actionable `verify` checks or clearly labeled `AI Conditional Projection (Not Stated Fact)` moves with baseline + trigger anchors. |
| `provenancePills` | Deduplicated citation badges (`Source N, Line L`) linking into the escaped expandable `#original-sources` drawer. |

`verified_fact`, `open_dependency` (collapsed `<details>` in HTML), and `conditional_branch` clearly separate grounded evidence from items requiring confirmation. Default first-screen caps are 5 cards and 2,400 UTF-8 bytes of card plain text (`maxQuoteChars = 100` code points). [Negotiation Collaboration](https://arxiv.org/abs/2410.09139) · [Cognitive Forcing](https://arxiv.org/abs/2102.09692) · [Overreliance](https://arxiv.org/abs/2212.06823) · [Verification Cost](https://doi.org/10.1002/aaai.12182) · [ExplainMeetSum](https://aclanthology.org/2023.acl-long.731/)

When `config.rendering.mode === 'synthesis'`, a frozen generator and separate reviewer (`reviewModel` / `reviewDecisionCards`) may rewrite slot text while preserving exact states, condition bindings, direct quotes, and byte reservations—reverting individual failing or oversized cards to template wording.

## Verification

Run `node --import tsx --test tests/decision-cards.test.mjs` from the repository root to verify Unicode offsets, authorization guards, conditional branches, byte caps, and HTML escaping.
