# Dialectical Assistance Research Pipeline

This pipeline brings **pre-meeting document graph construction, evidence bundle selection, low-cognitive-load briefing cards, baseline comparison, and human study export** together in one directory. It investigates whether explicitly tracking speakers, attack targets, and conditional scopes—under identical source material, role permissions, and display budgets—helps negotiators surface core tensions, form grounded responses, and reduce verification time and cognitive load.

## Quick Start

Run from the repository root using Node.js 22.13+ and installed repository dependencies. The synthetic fixture requires no model credentials, app server, or database.

```powershell
node --import tsx dialectical-pipeline/run.mjs --fixture
```

When inspecting rendered cards and participant study packs, write research outputs, participant materials, and private answer keys to separate directories. The example below creates a fresh temporary workspace and uses exclusive file creation.

```powershell
$runDir = Join-Path ([System.IO.Path]::GetTempPath()) ('dialectical-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $runDir | Out-Null
node --import tsx dialectical-pipeline/run.mjs --fixture `
  --output-dir (Join-Path $runDir 'research') `
  --study-public (Join-Path $runDir 'participants') `
  --study-key (Join-Path $runDir 'private-key.json')
```

Open `brief-*.html` inside `research/` in a browser to inspect cards, collapsible sections, and source citation jumps. `brief-*.md` provides static equivalents. `comparison-snapshot-*.json` records the frozen three-arm inputs and outputs per scenario, while `research-report.json` logs candidate recall and per-arm scores. Participant tasks and private keys share a common digest binding. Synthetic fixture reports include `syntheticFixture: true` to verify schemas and reproducibility.

## Modules & File Ownership

| Module | Primary Entry Points | Produced Artifacts |
| --- | --- | --- |
| [Graph & Retrieval](graph/README.md) | `graph/dialectical-graph.mjs`, `graph/semantic-links.mjs`, `graph/build-argument-graph.mjs` | Sealed pre-meeting snapshots, dual-layer proposition graphs, standalone retrieval, and claim audits |
| [Selection & Skill Training](selection/README.md) | `selection/subgraph-selector.mjs`, `selection/skill-evolution.ts`, `selection/train-subgraph-policy.mjs` | Anonymized control views, selection traces, learned policy weights, and versioned selection skills |
| [Decision Cards Rendering](rendering/README.md) | `rendering/decision-cards.mjs` | HTML, Markdown, and plain-text briefs with span citations, verification flags, and conditional branches |
| [Baselines & Evaluation](evaluation/README.md) | `evaluation/negotiation-chatbot-baselines.mjs`, `evaluation/negotiation-prep-replay.mjs`, `evaluation/semantic-link-experiment.mjs` | Two chatbot baselines, frozen trajectory replay, hotspot & faithfulness scoring, and overhead proxies |
| [Human Study Export](study/README.md) | `study/negotiation-study.mjs` | De-identified snapshots, Latin-square groups, private answer keys, and behavioral event contracts |
| [Model Adapters](adapters/README.md) | `adapters/semantic-link-chat-adapter.mjs` | Frozen chat completion and dense embedding adapters |
| [Synthetic Fixtures](fixtures/README.md) | `fixtures/dialectical-assistance.mjs` | Deterministic three-arm scenarios, synthetic models, and reference checks |
| [Experiment Artifacts](artifacts/README.md) | `selection/evaluate-extraction-coverage.mjs`, `artifacts/scripts/` | Preserved v1 checkpoint, Stage 1 Pareto sweeps, LOFO CV reports, and blind OOD / same-domain evaluations |

[pipeline.mjs](pipeline.mjs) is the main programmatic entrypoint exporting `prepareDialecticalBundles`, `runDialecticalAssistance`, and `evaluateDialecticalAssistance`. [run.mjs](run.mjs) loads manifests, selects train/eval splits by family, loads adapters, and writes reports. Shared sparse/dense ranking lives in [graph/hybrid-retrieval.mjs](graph/hybrid-retrieval.mjs) and is shared across both the main pipeline and Hybrid RAG.

```mermaid
flowchart LR
    S[Role-Authorized Pre-Meeting Snapshot] --> G[Dual-Layer Passage & Proposition Graph]
    G --> B[Evidence Closure & Candidate Cards]
    B --> P[Subgraph Extraction & Early STOP]
    T[Independent Train-Family Downstream Reference] --> P
    P --> C[Four-Slot Decision Brief]
    S --> L[Long-Context Chatbot]
    S --> H[Hybrid RAG Chatbot]
    C --> F[Frozen Three-Arm Outputs]
    L --> F
    H --> F
    F --> E[Replay & Automatic Evaluation]
    R[Meeting Transcripts & Independent Adjudication] --> E
    F --> U[De-Identified Human Study Pack]
```

## Research Design

### Make Evidence Verifiable and Relations Reusable

Graph construction first determines which claims are verifiable, intercepts unresolved external anaphora, and preserves truth-determining conditions, actors, and timing. Source passages and decontextualized propositions are stored in linked layers. Directed attacks pinpoint `premise`, `inference`, or `conclusion`, while conditions retain explicit `appliesTo` scoping. Inferred explanations preserve source provenance, separating factual records from speaker-attributed claims. Candidate pair recall and final edge accuracy are audited independently to isolate errors across retrieval, relation judgment, and condition binding. [Claimify](https://aclanthology.org/2025.acl-long.348/) · [PropRAG](https://aclanthology.org/2025.emnlp-main.317/) · [ProStruct-RAG](https://aclanthology.org/2026.emnlp-main.294/) · [HippoRAG 2](https://proceedings.mlr.press/v267/gutierrez25a.html) · [DialAM-2024](https://aclanthology.org/2024.argmining-1.8/) · [ASPIC+](https://doi.org/10.1080/19462166.2013.869766)

### Optimize Selection Under Fixed Evidence

Plan A evaluates terminal states of `EXPAND`, `SELECT`, and `STOP` using independent train-family downstream references to fit numerical weights. When training rewards are unavailable, Plan B runs PCST-style greedy selection over reachable connected components under shared budgets, charging explicit edge and bridge costs. Plan C reflects over anonymized structural views and redacted topic summaries to evolve selection/stop skills validated on a held-out dev family. Model weights remain frozen; reward signals flow strictly to selection and scoring. [G-Retriever](https://proceedings.neurips.cc/paper_files/paper/2024/hash/efaf1c9726648c8ba363a5c927440529-Abstract-Conference.html) · [SubgraphRAG](https://arxiv.org/abs/2410.20724) · [GEPA](https://arxiv.org/abs/2507.19457) · [REINFORCE](https://doi.org/10.1007/BF00992696)

### Render and Evaluate for Negotiator Needs

First-screen cards foreground core tensions, critical conditions, suggested verification/response moves, and clickable source badges. Open verification prompts collapse by default, and conditional branches display their exact trigger premises. Selected cards may be paraphrased via a frozen generator and separate reviewer while preserving slot status, condition bindings, and exact code-point citations. All three arms share an interactive HTML citation drawer in participant packs. Automated evaluation separately reports hotspot coverage, faithfulness/specificity/conciseness, and cognitive overhead proxies, while completion time, accuracy, calibration, and NASA-TLX are collected in human studies. [Negotiation Co-Creation](https://arxiv.org/abs/2410.09139) · [Verification Cost](https://doi.org/10.1002/aaai.12182) · [Cognitive Forcing](https://arxiv.org/abs/2102.09692) · [ExplainMeetSum](https://aclanthology.org/2023.acl-long.731/) · [ICAT](https://aclanthology.org/2025.findings-acl.693/) · [FineSurE](https://aclanthology.org/2024.acl-long.51/) · [ACE](https://aclanthology.org/2024.emnlp-main.709/) · [Human-AI Decision Evaluation](https://aclanthology.org/2024.findings-emnlp.439/)

## Data Flow & Engineering Boundaries

1. **Frozen Inputs.** `caseId/familyId/snapshotId/roleId/asOfTurn` uniquely identify each session, family, role, and pre-meeting cutoff. All modules operate strictly on sealed authorized snapshots, verified via `sourceSha256`.
2. **Unified Citations.** `{documentId,start,end,quote}` uses half-open `[start, end)` Unicode code-point offsets over authorized passages. Span validity and semantic faithfulness are checked separately.
3. **Comparable Budgets.** The main pipeline and both chatbot baselines share the same display text byte cap. Each arm packs inputs under its configured input budget; oversized long-context snapshots record `input_budget_exceeded`.
4. **Strict Split Isolation.** `familySplits` are fixed before example selection or training. Graph building and selection inspect only pre-meeting documents; post-meeting transcripts remain in reviewer storage.
5. **Compatibility Shims.** Thin compatibility wrappers remain in legacy `lib/` and `scripts/` paths while canonical implementations live inside `dialectical-pipeline/`. Shared types, sandbox helpers, matchers, and LLM clients are reused from [run-sandbox.ts](../lib/sandbox/run-sandbox.ts), and [Python SemGraph](../semantic-graph-pipeline/README.md) provides optional control-view replay.

## Running Formal Experiments & Pareto Coverage

See [Graph](graph/README.md) and [Adapters](adapters/README.md) for manifest examples, model settings, and role permissions. A formal manifest specifies `{cases, familySplits, config}`.

```powershell
node --import tsx dialectical-pipeline/run.mjs `
  --input MANIFEST_JSON `
  --adapter dialectical-pipeline/adapters/semantic-link-chat-adapter.mjs `
  --gold INDEPENDENT_GOLD_JSON --require-audit
```

When using Plan A, supply `--frozen-candidates CANDIDATES_JSON` and `--train-references TRAIN_REFERENCE_JSON`, or pass `--train-only` to fit and export policy weights and learning curves. To reproduce the Pareto raw-graph optimization and 3-fold LOFO extraction coverage evaluation, run:

```powershell
node --import tsx dialectical-pipeline/selection/evaluate-extraction-coverage.mjs `
  --output-dir dialectical-pipeline/artifacts/train-pareto-v2
```

For full details on preserved checkpoints, LOFO results, and blind OOD / same-domain generalization reports, see [artifacts/README.md](artifacts/README.md). To run, replay, or share the self-contained general chatbot control-group package (`0` external dependencies, plain `node`), see [chatbot-control-handoff/README.md](chatbot-control-handoff/README.md) or run from the repo root:

```powershell
node --import tsx dialectical-pipeline/experiments/chatbot-control/run-chatbot-control.mjs --replay-only
```

## Regression Tests

Run the core non-Vite test suites explicitly from the repository root (explicitly listing suites skips the legacy Vite SSR test that binds local ports):

```powershell
node --import tsx --test tests/dialectical-assistance.test.mjs tests/dialectical-graph.test.mjs tests/decision-cards.test.mjs tests/subgraph-selector.test.mjs tests/argument-context.test.mjs tests/semantic-links.test.mjs tests/semantic-argument-experiment.test.mjs tests/frozen-selection-candidates.test.mjs tests/transcript-scoring.test.mjs tests/dialectical-revision.test.mjs tests/negotiation-study.test.mjs tests/critic-pilot.test.mjs tests/transcript-input.test.mjs tests/sandbox-skill-evolution.test.mjs tests/chatbot-control-experiment.test.mjs
```
