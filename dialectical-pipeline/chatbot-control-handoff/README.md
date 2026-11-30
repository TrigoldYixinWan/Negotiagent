# Dialectical Pipeline — General Chatbot Control-Group Handoff Bundle

This folder is a **100% self-contained, zero-dependency, pure-English benchmark package** comparing general negotiation-preparation chatbots against the `dialectical-pipeline` under identical authorized pre-meeting documents, participant goal prompts, UTF-8 brief byte budgets (`<= 3500` bytes), and frozen transcript-hotspot scoring (`gpt-6.2-sol`).

You can copy this single folder anywhere outside its source repository and run every test, offline replay, or custom-LLM experiment directly with **Node.js `>= 22`** (no `npm install`, no `tsx`, and no external project files required).

## Directory Layout

```text
chatbot-control-handoff/
├── package.json                                  # Standalone ESM manifest (plain node scripts)
├── README.md                                     # This guide
├── src/
│   ├── prompts.mjs                               # Prompt & budget parity profiles (3 control arms)
│   ├── run-chatbot-control.mjs                   # Main CLI runner & evaluator
│   ├── adapters/
│   │   ├── codex-generation-adapter.mjs          # Authenticated Codex desktop CLI adapter
│   │   └── custom-adapter-example.mjs            # OpenAI-compatible HTTP endpoint adapter example
│   ├── core/
│   │   ├── argument-context.mjs                  # Local pair/context planner (standalone)
│   │   ├── cli.mjs                               # CLI bootstrap helper
│   │   ├── dialectical-graph.mjs                 # Snapshot sealing (`sealDialecticalSnapshot`) & anchoring
│   │   ├── fixture.mjs                           # Deterministic offline smoke fixture
│   │   ├── hybrid-retrieval.mjs                  # BM25/hybrid passage ranker
│   │   ├── negotiation-chatbot-baselines.mjs     # Canonical `runNegotiationChatbot` harness
│   │   ├── negotiation-prep-replay.mjs           # Canonical `scorePreparationDiagnostics` scorer
│   │   └── point-scorer.mjs                      # Standalone `extractTranscriptHotspots` & `scoreAnchoredPointsAgainstHotspots`
│   └── lib/
│       └── matching.mjs                          # Pure-JS Hungarian maximum-weight bipartite matcher
├── data/
│   ├── manifest-6-cases.json                     # Authorized BEFORE snapshots (6 non-sealed cases only)
│   ├── dialectical-benchmarks.json               # Pre-computed dialectical baselines for comparison tables
│   └── hotspots/                                 # Frozen independent AFTER-transcript hotspots
│       ├── osage.json                            # 60 hotspots
│       ├── epa.json                              # 24 hotspots
│       ├── port.json                             # 12 hotspots
│       ├── w3c.json                              # 36 hotspots
│       ├── fda.json                              # 3 hotspots
│       └── spokane.json                          # 12 hotspots
├── review-only/
│   └── transcripts/                              # Complete AFTER-meeting records (100% quote-verified)
│       ├── TRANSCRIPTS_MANIFEST.json             # SHA-256 digests, originals list, quote verification
│       ├── osage.txt                             # BIA Osage transcript text (131 KB)
│       ├── epa.txt                               # EPA CDR meeting summary text (46 KB)
│       ├── port.txt                              # Port St. Lucie Local 298 minutes text (12 KB)
│       ├── w3c.txt                               # W3C AGWG TPAC minutes text (89 KB)
│       ├── fda.txt                               # FDA PDUFA7 excerpt text (1.4 KB)
│       ├── spokane.txt                           # Spokane County minutes text (14 KB)
│       └── originals/                            # Source PDFs, raw OCR dumps & page review JSONs
├── results/
│   ├── chatbot-control-summary.md                # Readable markdown comparison report
│   ├── chatbot-control-report.json               # Complete structured metrics & diagnostics
│   ├── generations/<profile>/<case>.json         # Cached `gpt-6.2-sol` outputs (18 files)
│   └── point-scores/<case>.json                  # Cached `gpt-6.2-sol` ratings & hotspot matches (6 files)
└── tests/
    └── chatbot-control.test.mjs                  # Offline `node --test` unit suite (5 tests)
```

The public GitHub checkout contains the code and synthetic fixtures. The archived transcripts, frozen hotspot data under `data/hotspots/`, and cached case results are local evaluation assets. Real-case replay and hotspot extraction require the corresponding local assets. The transcript integrity test skips when the local archive manifest is absent.

## Recorded Results (`gpt-6.2-sol` Generator & Scorer)

All 18 live runs (`6` non-sealed cases × `3` chatbot profiles) completed cleanly with `0` invalid or ambiguous citations, yet grounded hotspot coverage lagged behind `dialectical-pipeline` due to free-form synthesis failing strict verbatim-span grounding checks (`faithfulness` `0.3750–0.5833` vs. `0.5962–0.6250`):

| Evaluation Slice | `long_context_default` F1 | `long_context_matched4` F1 | `hybrid_rag_matched4` F1 | Dialectical `graph_only_purified` F1 |
| --- | ---: | ---: | ---: | ---: |
| Overall All-6 Non-Sealed Macro | **0.0830** (`faith. 0.5099`) | 0.0546 (`faith. 0.3750`) | 0.0356 (`faith. 0.5833`) | — |
| Train-3 (`Osage, EPA, Port`) | 0.0508 | 0.0580 | 0.0199 | **0.2793** (Beam LOFO) |
| Cross-Domain Blind OOD (`W3C, FDA`) | 0.0396 | 0.0000 | 0.0000 | **0.2291** (Zero-Shot Beam) |
| Same-Domain Labor (`Port, Spokane`) | 0.1822 | 0.1341 | 0.0769 | **0.2274** (2-Fold CV Beam) |

Notice that prior to grounding enforcement, `long_context_matched4` achieved `0.3072` semantic F1 across all 6 cases (`semanticWithoutGroundingF1`), demonstrating that the performance gap stems from ungrounded free-form blending rather than topic identification alone. See [`results/chatbot-control-summary.md`](results/chatbot-control-summary.md) for full per-case tables.

## Quick Start (Zero Dependencies, Offline Ready)

Run all commands inside `chatbot-control-handoff/`:

```bash
# 1. Run standalone unit tests (0 LLM calls)
node --test tests/chatbot-control.test.mjs

# 2. Run deterministic offline smoke test (0 LLM calls)
node src/run-chatbot-control.mjs --fixture --output-dir ./tmp-fixture-out

# 3. Replay and re-verify the recorded report from cached generations & point scores (0 LLM calls)
node src/run-chatbot-control.mjs --replay-only
```

## Running With Your Own Model or Prompt

1. **Test a new prompt profile**: Add or edit an entry in [`src/prompts.mjs`](src/prompts.mjs), pass a fresh `--output-dir results-custom`, and run only that profile:
   ```bash
   node src/run-chatbot-control.mjs \
     --profiles my_custom_prompt \
     --adapter src/adapters/custom-adapter-example.mjs \
     --model gpt-4o \
     --scorer-model gpt-4o \
     --output-dir results-custom
   ```
2. **Swap LLM backend**: Copy [`src/adapters/custom-adapter-example.mjs`](src/adapters/custom-adapter-example.mjs) and export `async function generate({ model, system, user, maxTokens, signal })` returning `{ text, usage }`.
3. **Run subsets**: Pass `--cases osage,w3c` to iterate quickly before running all 6 cases.
4. **Re-extract hotspots from raw transcripts (optional)**: Pass `--reextract-hotspots` to re-run `extractTranscriptHotspots` over `review-only/transcripts/<case>.txt` with your `--scorer-model` (cached per transcript SHA-256 under `<output-dir>/extracted-hotspots/`):
   ```bash
   node src/run-chatbot-control.mjs \
     --reextract-hotspots \
     --adapter src/adapters/custom-adapter-example.mjs \
     --model gpt-4o \
     --scorer-model gpt-4o \
     --output-dir results-custom-reextracted
   ```

## Sealed-Split Guardrail

- `kyoto` (`dev`) and `panama` (`test`) are **intentionally excluded** from `data/manifest-6-cases.json`, `review-only/transcripts/`, and hard-blocked in [`resolveSelectedCases`](src/run-chatbot-control.mjs).
