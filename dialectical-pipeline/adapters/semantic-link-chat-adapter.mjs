export async function generate({
  model,
  system,
  user,
  maxTokens,
  signal,
  temperature = 0,
}) {
  const [{ requestLlmCompletion }, { resolveLlmConfig }] = await Promise.all([
    import('../../lib/llm-client.ts'),
    import('../../lib/llm-config.ts'),
  ]);
  const config = resolveLlmConfig(
    {
      apiUrl: process.env.LLM_API_URL,
      apiKey: process.env.LLM_API_KEY,
      model,
    },
    {},
  );
  if (!config)
    throw new Error('The benchmark requires a configured model endpoint.');
  return requestLlmCompletion(config, {
    system,
    user,
    maxTokens,
    signal,
    temperature,
    responseFormat: 'json_object',
  });
}

export function createEmbeddingAdapter(
  { apiUrl, model, apiKey, batchSize = 64, timeoutMs = 30_000 },
  fetchImpl = fetch,
) {
  let endpoint;
  try {
    endpoint = new URL(apiUrl);
  } catch {
    throw new Error('EMBEDDING_API_URL must be a full HTTP or HTTPS endpoint.');
  }
  if (
    !['http:', 'https:'].includes(endpoint.protocol) ||
    endpoint.username ||
    endpoint.password ||
    typeof model !== 'string' ||
    !model.trim() ||
    (apiKey !== undefined && typeof apiKey !== 'string') ||
    !Number.isSafeInteger(batchSize) ||
    batchSize < 1 ||
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 2_147_483_647
  ) {
    throw new Error(
      'Configure the embedding endpoint, model and positive request limits.',
    );
  }
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey?.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`;
  return async (texts, { signal } = {}) => {
    if (
      !Array.isArray(texts) ||
      !texts.every((text) => typeof text === 'string' && text.trim())
    ) {
      throw new Error('Embeddings require nonempty input strings.');
    }
    const vectors = [];
    let dimension = null;
    for (let i = 0; i < texts.length; i += batchSize) {
      const input = texts.slice(i, i + batchSize);
      const deadline = AbortSignal.timeout(timeoutMs);
      let response;
      let payload;
      try {
        response = await fetchImpl(endpoint.toString(), {
          method: 'POST',
          headers,
          body: JSON.stringify({ model: model.trim(), input }),
          signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
        });
        if (response.ok) payload = await response.json();
      } catch {
        throw new Error('The embedding request or response failed.');
      }
      if (!response.ok)
        throw new Error(
          `The embedding endpoint returned HTTP ${response.status}.`,
        );
      if (
        !Array.isArray(payload?.data) ||
        payload.data.length !== input.length ||
        !payload.data.every(
          (row) =>
            Number.isSafeInteger(row?.index) && Array.isArray(row.embedding),
        )
      ) {
        throw new Error(
          'The embedding endpoint returned invalid indexed vectors.',
        );
      }
      const batch = payload.data.toSorted(
        (left, right) => left.index - right.index,
      );
      dimension ??= batch[0].embedding.length;
      if (
        !dimension ||
        !batch.every(
          ({ index, embedding }, expected) =>
            index === expected &&
            embedding.length === dimension &&
            embedding.every(Number.isFinite),
        )
      ) {
        throw new Error(
          'The embedding endpoint returned inconsistent vector indices or dimensions.',
        );
      }
      vectors.push(...batch.map(({ embedding }) => embedding));
    }
    return vectors;
  };
}

export async function embed(texts, options) {
  const adapter = createEmbeddingAdapter({
    apiUrl: process.env.EMBEDDING_API_URL,
    model: process.env.EMBEDDING_MODEL,
    apiKey: process.env.EMBEDDING_API_KEY,
    batchSize:
      process.env.EMBEDDING_BATCH_SIZE === undefined
        ? undefined
        : Number(process.env.EMBEDDING_BATCH_SIZE),
    timeoutMs:
      process.env.EMBEDDING_TIMEOUT_MS === undefined
        ? undefined
        : Number(process.env.EMBEDDING_TIMEOUT_MS),
  });
  return adapter(texts, options);
}
