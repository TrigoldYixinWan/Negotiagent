import { env } from 'cloudflare:workers';
import { LlmConfigError, resolveLlmConfig } from '@/lib/llm-config';
import { requestLlmText } from '@/lib/llm-client';
import { answerFromGraph } from '@/lib/graded-chat.mjs';

export const runtime = 'edge';
export async function POST(request: Request) {
  const reply = (value: unknown, status = 200) =>
    Response.json(value, { status, headers: { 'cache-control': 'no-store' } });
  try {
    const raw = await request.text();
    if (raw.length > 100_000)
      return reply({ error: 'Graph context exceeds the request limit.' }, 413);
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return reply({ error: 'Expected JSON.' }, 400);
    }
    if (!body || typeof body !== 'object')
      return reply({ error: 'Expected a graph question.' }, 400);
    const settings = body.settings ?? {};
    if (
      typeof settings !== 'object' ||
      Array.isArray(settings) ||
      Object.entries(settings).some(
        ([k, v]) =>
          !['apiUrl', 'model', 'apiKey'].includes(k) || typeof v !== 'string',
      )
    ) {
      return reply({ error: 'Invalid model settings.' }, 400);
    }
    const config = resolveLlmConfig(settings, env);
    if (!config)
      return reply(
        {
          error:
            'Add an endpoint and key in API settings, or configure the model on the server.',
        },
        422,
      );
    return reply(
      await answerFromGraph(
        body,
        (input: Parameters<typeof requestLlmText>[1]) =>
          requestLlmText(config, input),
      ),
    );
  } catch (error) {
    const status =
      error instanceof LlmConfigError
        ? error.statusCode
        : (error as { status?: number })?.status;
    return reply(
      {
        error:
          status && error instanceof Error
            ? error.message
            : 'The model request failed. Check the server model configuration.',
      },
      status || 502,
    );
  }
}
