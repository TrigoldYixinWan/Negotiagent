import type { LlmConfig } from './llm-config';

type LlmInput = {
  system: string;
  user: string;
  maxTokens?: number;
  temperature?: number;
  responseFormat?: 'json_object';
  signal?: AbortSignal;
};

export class LlmResponseError extends Error {
  constructor(
    message: string,
    readonly kind:
      | 'http'
      | 'truncated'
      | 'invalid_json'
      | 'invalid_structure'
      | 'refusal'
      | 'response',
  ) {
    super(message);
    this.name = 'LlmResponseError';
  }
}

async function endpointError(response: Response) {
  // Provider messages can echo submitted credentials or source material. Only
  // expose known error codes and our own explanations, never the raw body.
  const payload = (await response.json().catch(() => null)) as {
    error?: { code?: unknown };
  } | null;
  const code = payload?.error?.code;
  const messages: Record<string, string> = {
    invalid_api_key:
      'The API key was rejected. Check that it belongs to this endpoint and is still active.',
    insufficient_quota:
      'The API account has insufficient quota. Check its API credits and spending limits.',
    credit_balance_exhausted:
      'The API account has no remaining prepaid credits.',
    model_not_found: 'The selected model is unavailable to this API key.',
    unsupported_parameter: 'The model does not support a requested parameter.',
    context_length_exceeded: 'The request exceeds the model context limit.',
  };
  const detail =
    typeof code === 'string' && Object.hasOwn(messages, code)
      ? messages[code]
      : response.status === 401
        ? 'Authentication failed. Check the API key and endpoint.'
        : response.status === 429
          ? 'The API rejected the request because of a rate or usage limit.'
          : 'Check the endpoint, model and API access.';
  return new LlmResponseError(
    `The model endpoint returned status ${response.status}. ${detail}`,
    'http',
  );
}

export async function requestLlmCompletion(config: LlmConfig, input: LlmInput) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45_000);
  const signal = input.signal
    ? AbortSignal.any([input.signal, controller.signal])
    : controller.signal;
  try {
    const response = await fetch(config.apiUrl, {
      method: 'POST',
      signal,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        temperature: input.temperature ?? 0.15,
        max_tokens: input.maxTokens ?? 1500,
        ...(input.responseFormat
          ? { response_format: { type: input.responseFormat } }
          : {}),
        messages: [
          { role: 'system', content: input.system },
          { role: 'user', content: input.user },
        ],
      }),
    });
    if (!response.ok) throw await endpointError(response);
    const data = (await response.json().catch(() => null)) as {
      choices?: {
        finish_reason?: string;
        message?: { content?: string; refusal?: string };
      }[];
      output_text?: string;
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        completion_tokens_details?: { reasoning_tokens?: number };
      };
    } | null;
    if (!data || typeof data !== 'object')
      throw new LlmResponseError(
        'The endpoint returned a non-JSON API response. Check the full Chat Completions URL.',
        'response',
      );
    const choice = data.choices?.[0];
    if (choice?.message?.refusal || choice?.finish_reason === 'content_filter')
      throw new LlmResponseError(
        'The model declined this request; no preparation output was accepted.',
        'refusal',
      );
    if (choice?.finish_reason === 'length')
      throw new LlmResponseError(
        'The model reply was truncated at the output token limit.',
        'truncated',
      );
    const content = choice?.message?.content || data.output_text || '';
    if (typeof content !== 'string' || !content.trim())
      throw new LlmResponseError(
        'The model endpoint returned an empty response.',
        'response',
      );
    const usage: Record<string, number> = {};
    for (const [name, count] of Object.entries({
      inputTokens: data.usage?.prompt_tokens,
      outputTokens: data.usage?.completion_tokens,
      reasoningTokens: data.usage?.completion_tokens_details?.reasoning_tokens,
    })) {
      if (
        typeof count === 'number' &&
        Number.isSafeInteger(count) &&
        count >= 0
      )
        usage[name] = count;
    }
    return { text: content.trim(), usage };
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError')
      throw new Error('The model endpoint timed out.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export async function requestLlmText(config: LlmConfig, input: LlmInput) {
  return (await requestLlmCompletion(config, input)).text;
}

// Preparation only: bounded retries preserve the entire input and regenerate a
// complete JSON object. Research Sandbox generation retains its pinned budget.
export async function requestLlmJson(
  config: LlmConfig,
  input: LlmInput & {
    stage: string;
    validate?: (value: Record<string, unknown>) => string | null;
  },
): Promise<Record<string, unknown>> {
  let maxTokens = input.maxTokens ?? 1500;
  let correction = '';
  for (let attempt = 0; ; attempt++) {
    try {
      const content = await requestLlmText(config, {
        ...input,
        maxTokens,
        responseFormat: 'json_object',
        system: `${input.system}\nReturn one complete JSON object. Keep entries concise enough to finish within the output limit.${correction}`,
      });
      let parsed: unknown;
      try {
        parsed = JSON.parse(content);
      } catch {
        /* rejected below */
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
        throw new LlmResponseError(
          'The model reply was not a valid JSON object.',
          'invalid_json',
        );
      const value = parsed as Record<string, unknown>;
      const problem = input.validate?.(value);
      if (problem) throw new LlmResponseError(problem, 'invalid_structure');
      return value;
    } catch (error) {
      const recoverable =
        error instanceof LlmResponseError &&
        ['truncated', 'invalid_json', 'invalid_structure'].includes(error.kind);
      if (!recoverable || attempt >= 2)
        throw new Error(
          `${input.stage}: ${error instanceof Error ? error.message : 'Model request failed.'}`,
        );
      if (error.kind === 'truncated')
        maxTokens = Math.min(maxTokens * 2, 12_000);
      // Validation messages are locally authored shape diagnostics, never model text.
      correction = ` The previous response was rejected: ${error.message} Regenerate the complete object with the required field types.`;
    }
  }
}
