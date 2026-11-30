# General Chatbot Control-Group Experiment

This folder provides a self-contained control-group pipeline for evaluating general negotiation-preparation chatbots under the **exact same authorized BEFORE documents, goal prompt, display budget, and AFTER-transcript hotspot rubric** used by `dialectical-pipeline`.

## Experimental Design

All control arms call [`runNegotiationChatbot`](../../evaluation/negotiation-chatbot-baselines.mjs) so that source sealing, UTF-8 byte display caps, and character-exact verbatim quote citation checks match the dialectical preparation pipeline:

| Profile ID | Baseline Mode | Input Context | Display Cap | Prompt Budget Parity |
| --- | --- | --- | --- | --- |
| `long_context_default` | `chatbot_long_context` | All authorized BEFORE documents (`<=30KB`) | `3500B` | Same preparation goal; unconstrained point count |
| `long_context_matched4` | `chatbot_long_context` | All authorized BEFORE documents (`<=30KB`) | `3500B` | Explicit `<=4` points to match `maxCards: 4` |
| `hybrid_rag_matched4` | `chatbot_hybrid_rag` | Top-12 sparse/hybrid passages | `3500B` | Explicit `<=4` points over retrieved passages only |

## Scoring Parity & Sealed-Split Guardrails

- Every generated point across all profiles for a case is submitted in a single de-duplicated batch to [`scoreAnchoredPointsAgainstHotspots`](../../selection/transcript-scoring.mjs) using the **frozen AFTER-transcript hotspot inventory** and **the same `gpt-6.2-sol` scorer prompt** (`ratingSystem` + `matchingSystem`).
- Final metrics are computed by [`scorePreparationDiagnostics`](../../evaluation/negotiation-prep-replay.mjs), which enforces **groundedness**: points without exact locatable verbatim quotes receive `grounded: false` and earn zero hotspot recall credit, while an additional diagnostic (`semanticWithoutGroundingCheck`) records semantic hotspot hits prior to grounding enforcement.
- **Sealed splits**: `kyoto` (dev) and `panama` (test) are hard-blocked in [`resolveSelectedCases`](./run-chatbot-control.mjs).

## CLI Usage

Run from the repository root (`Shell4Simu1/`):

```powershell
# 1. Deterministic offline fixture verification (0 LLM calls)
node --import tsx dialectical-pipeline/experiments/chatbot-control/run-chatbot-control.mjs --fixture

# 2. Full 6-case live run (requires authenticated desktop CLI in env PILOT_CODEX_EXECUTABLE)
node --import tsx dialectical-pipeline/experiments/chatbot-control/run-chatbot-control.mjs

# 3. Deterministic offline replay from cached generations & point scores (0 LLM calls)
node --import tsx dialectical-pipeline/experiments/chatbot-control/run-chatbot-control.mjs --replay-only
```

Generated artifacts are stored under [`dialectical-pipeline/artifacts/chatbot-control/`](../../artifacts/README.md).
