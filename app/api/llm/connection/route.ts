import { getBindings } from '@/db/bindings';
import {
  LlmConfigError,
  resolveLlmConfig,
  type LlmConfigInput,
} from '@/lib/llm-config';
import { requestLlmJson } from '@/lib/llm-client';

export const runtime = 'edge';

// No documents, session data, or persisted credentials enter this diagnostic.
export async function POST(request: Request) {
  const reply = (value: unknown, status = 200) =>
    Response.json(value, { status, headers: { 'cache-control': 'no-store' } });
  try {
    const raw = await request.text();
    if (raw.length > 16_384)
      return reply({ error: 'Connection settings are too large.' }, 413);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return reply({ error: 'Connection settings must be valid JSON.' }, 400);
    }
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return reply({ error: 'Connection settings must be an object.' }, 400);
    const input = body as Record<string, unknown>;
    for (const key of Object.keys(input)) {
      if (
        !['apiUrl', 'apiKey', 'model'].includes(key) ||
        typeof input[key] !== 'string'
      )
        return reply(
          { error: 'Use string values for endpoint, key and model.' },
          400,
        );
    }
    const { runtime: bindings } = getBindings();
    const config = resolveLlmConfig(input as LlmConfigInput, bindings);
    if (!config)
      return reply(
        {
          error:
            'No active model configuration. Enter an API key here, or configure .dev.vars and restart the web service.',
        },
        422,
      );
    const result = await requestLlmJson(config, {
      stage: 'Connection test',
      maxTokens: 128,
      temperature: 0,
      system: 'This is a connectivity test. Return only a JSON object.',
      user: 'Return {"ok":true}.',
    });
    if (result.ok !== true)
      return reply(
        {
          error:
            'The endpoint responded but did not return the expected test object.',
        },
        502,
      );
    return reply({
      ok: true,
      source: input.apiKey !== undefined ? 'page' : 'server',
      model: config.model,
      endpointHost: new URL(config.apiUrl).hostname,
    });
  } catch (error) {
    return reply(
      {
        error:
          error instanceof Error ? error.message : 'Connection test failed.',
      },
      error instanceof LlmConfigError ? error.statusCode : 502,
    );
  }
}
