# 01 Proposition-Level Graph Construction & Evidence Retrieval

This module builds a dual-layer dialectical argument graph strictly from documents visible to a given role at a given pre-meeting cutoff. The source layer preserves verifiable passages, while the proposition layer stores atomic claims and their dialectical relations for downstream selection and retrieval. Data schemas, audits, and the CLI live in [dialectical-graph.mjs](dialectical-graph.mjs), [audit-dialectical-graph.mjs](audit-dialectical-graph.mjs), and [build-argument-graph.mjs](build-argument-graph.mjs).

## Inputs & Access Boundaries

A snapshot requires `caseId`, `familyId`, `snapshotId`, `roleId`, integer `asOfTurn`, and `documents` (with unique `id`, `text`, `availableFromTurn`, and optional `roleIds`). Optional `passages` declare non-overlapping spans, `turn`, `availableFromTurn`, `speaker`, `party`, `replyTo`, and `roleIds`; otherwise documents split automatically into sentence passages.

```json
{
  "caseId": "case-1",
  "familyId": "delivery-agreement",
  "snapshotId": "case-1-party-a-turn-3",
  "roleId": "party-a",
  "asOfTurn": 3,
  "documents": [
    {
      "id": "transcript-1",
      "text": "Party A: Agree to deliver.\nParty B: Pending inspection.",
      "availableFromTurn": 1,
      "roleIds": ["party-a", "party-b"],
      "passages": [
        { "id": "p1", "start": 0, "end": 26, "turn": 2, "speaker": "Party A" },
        { "id": "p2", "start": 27, "end": 54, "turn": 3, "speaker": "Party B", "replyTo": "p1" }
      ]
    }
  ]
}
```

`sealDialecticalSnapshot` enforces role and turn visibility before computing `sourceSha256`. Unauthorized spans and unindexed gaps replace non-whitespace characters with `█` to preserve offsets and line breaks, and invisible `replyTo` pointers are cleared. All `{documentId, start, end, quote}` anchors use 0-based half-open Unicode code-point offsets.

## Construction Pipeline

1. **Atomize Propositions.** Supplies passages alongside permitted neighbor/reply context to the ICL annotator (preserving speaker attribution, timing, modality, negation, and truth conditions), or uses extractive splitting (`atomization: 'extractive'`) paired with syntactic ambiguity classification (`classifyPropositionAmbiguity`). Entries are classified as `resolved`, `ambiguous`, `unresolved`, or `none`. [Claimify](https://aclanthology.org/2025.acl-long.348/) · [PropRAG](https://aclanthology.org/2025.emnlp-main.317/)
2. **Plan Candidate Pairs.** Clusters propositions sequentially with size and hybrid similarity bounds, or builds multi-channel Plan B candidates across local document radius, sparse/dense neighborhood overlap, and cross-document BM25/RRF bridges. [Pair Planner](argument-context.mjs)
3. **Adjudge Argumentative Edges.** Evaluates batched pairs within evidence closure. Edges require valid endpoint anchors, scoped `appliesTo` conditions (`source` | `target`), actor/attributedActor anchors, monotonic turn checks for `temporal_update`, and `premise` / `inference` / `conclusion` targets for `targeted_attack`. [ProStruct-RAG](https://aclanthology.org/2026.emnlp-main.294/) · [DialAM](https://aclanthology.org/2024.argmining-1.8/) · [ASPIC+](https://doi.org/10.1080/19462166.2013.869766)
4. **Purify & Index.** Optionally filters short/verbless stubs, disclaimers, and near-duplicates via `purifyDialecticalPropositions` (`purify: true`), seals into `dialectical-1`, and indexes into [semantic-links.mjs](semantic-links.mjs) and [hybrid-retrieval.mjs](hybrid-retrieval.mjs). [HippoRAG 2](https://proceedings.mlr.press/v267/gutierrez25a.html)

| Edge Type | Direction & Evidence Constraint |
| --- | --- |
| `contradiction`, `incompatible_requirements`, `conflict` | Symmetric edge; condition `appliesTo` bindings canonicalize with endpoints. |
| `targeted_attack` | Directed from challenger to challenged claim with optional attack target kind. |
| `conditional_scope` | Directed edge with at least one anchored condition and `appliesTo` binding. |
| `temporal_update` | Directed from later turn claim (`source.turn > target.turn`) to superseded claim. |
| `support` | Directed from supporting ground to supported proposition with dual endpoint anchors. |

## Options & Fallbacks

| Parameter | Default | Role |
| --- | --- | --- |
| `plan` | `A` | Plan A uses frozen embeddings + ICL; Plan B supports sparse/extractive and dense channels. |
| `atomization` / `coarse` | `icl` / `false` | `extractive` splits passages syntactically; `coarse` maps conflict subtypes into `conflict`. |
| `atomizationContextRadius` | `1` | Same-document neighbor passages included around the focal passage during ICL atomization. |
| `minTopicSimilarity` / `denseWeight` | `0.50` / `0.60` | Cluster coherence threshold and dense interpolation weight. |
| `maxClusterSize` | `32` | Maximum propositions per cluster. |
| `localRadius` / `denseTop` / `replyDepth` | `6` / `5` / `3` | Plan B window and cross-document neighbor caps plus reply-chain traversal depth. |
| `maxPlannedPairs` | `25000` | Global candidate pair cap. |
| `maxUnitsPerBatch` / `maxInputBytes` | `8` / `18000` | Per-batch job count and JSON payload byte budget. |
| `maxTokens` / `timeoutMs` | `2600` / `30000` | Per-request model output budget and abort timeout. |

## Running from Repo Root

Inspect sealed passage counts without model calls:

```powershell
node --import tsx dialectical-pipeline/graph/build-argument-graph.mjs --snapshot SNAPSHOT_JSON
```

Build a graph using the bundled adapters ([semantic-link-chat-adapter.mjs](../adapters/semantic-link-chat-adapter.mjs)):

```powershell
node --import tsx dialectical-pipeline/graph/build-argument-graph.mjs --snapshot SNAPSHOT_JSON --plan A --adapter GENERATOR --embedding-adapter EMBEDDER --model MODEL --output NEW_GRAPH_JSON
node --import tsx dialectical-pipeline/graph/build-argument-graph.mjs --snapshot SNAPSHOT_JSON --plan B --atomization extractive --coarse --adapter GENERATOR --model MODEL --output NEW_GRAPH_JSON
```

Audit candidate pair recall and claim entailment against held-out gold pairs (`[{"from":"p2","to":"p1","crossTurn":true}]`):

```powershell
node dialectical-pipeline/graph/audit-dialectical-graph.mjs --graph GRAPH_JSON --gold ANNOTATED_PAIRS_JSON --threshold 0.85 --claim-reviews REVIEWS_JSON
```

The audit reports both overall pair recall and cross-turn recall, exiting with code `2` if below `threshold`.
