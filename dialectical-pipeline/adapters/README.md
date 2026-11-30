# Frozen Model Adapters

[semantic-link-chat-adapter.mjs](semantic-link-chat-adapter.mjs) routes research model calls to the repository LLM client. Graph construction and chatbot baselines use the text generation interface, while Graph Plan A, dual-layer retrieval, and Hybrid RAG use the dense embedding interface. Synthetic tests supply both interfaces via dependency injection.

## Interfaces & Contracts

| Interface | Input | Output |
| --- | --- | --- |
| `generate` | `{model, system, user, maxTokens, signal}` | `{text, usage}` from the underlying client. JSON payloads are parsed and validated per stage. |
| `embed` | Non-empty ordered array of strings plus optional `{signal}` | Equal-dimension float vectors aligned in input order. Indices and dimensions are validated. |
| `createEmbeddingAdapter` | Embedding endpoint URL, model name, API key, batch size, timeout, and optional `fetchImpl` | Injectable `embed` function for local or test execution. |

Endpoint access reuses [`llm-client.ts`](../../lib/llm-client.ts) and [`llm-config.ts`](../../lib/llm-config.ts). System prompts, authorized snapshots, evaluation references, and per-arm budgets are governed independently by each calling module.

## Environment Variables

| Variable | Purpose |
| --- | --- |
| `LLM_API_URL`, `LLM_API_KEY` | Chat Completions client credentials. Model IDs come from CLI flags or experiment manifests. |
| `EMBEDDING_API_URL`, `EMBEDDING_MODEL` | Full HTTP(S) embedding endpoint URL and model identifier. |
| `EMBEDDING_API_KEY` | Supplied when required by the embedding service. |
| `EMBEDDING_BATCH_SIZE`, `EMBEDDING_TIMEOUT_MS` | Defaults: `64` items per batch and `30000` ms timeout. |

```powershell
node --import tsx --env-file=.dev.vars dialectical-pipeline/run.mjs `
  --input MANIFEST_JSON `
  --adapter dialectical-pipeline/adapters/semantic-link-chat-adapter.mjs
```

Standalone graph builds can pass `--adapter` and `--embedding-adapter` separately. Record model identifiers and versions whenever switching endpoints, and keep visible materials and budgets identical across compared arms. See [Repository README](../../README.md#model-configuration) for local configuration.

```powershell
node --test tests/semantic-embedding-adapter.test.mjs
```
