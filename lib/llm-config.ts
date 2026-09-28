export type LlmConfig = {
  apiUrl: string;
  apiKey: string;
  model: string;
};

export type LlmConfigInput = {
  apiUrl?: string;
  apiKey?: string;
  model?: string;
};

export class LlmConfigError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'LlmConfigError';
    this.statusCode = statusCode;
  }
}

function parseEndpoint(rawUrl: string, label: string, statusCode: number) {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new LlmConfigError(`${label} must be a valid absolute URL.`, statusCode);
  }
  if (parsed.protocol !== 'https:' && parsed.hostname !== 'localhost') {
    throw new LlmConfigError(`${label} must use HTTPS.`, statusCode);
  }
  return parsed.toString();
}

export function resolveLlmConfig(
  input: LlmConfigInput,
  runtime: Cloudflare.Env,
): LlmConfig | null {
  const hasRequestConfig =
    input.apiUrl !== undefined ||
    input.apiKey !== undefined ||
    input.model !== undefined;
  const requestApiUrl = input.apiUrl?.trim() || '';
  const requestApiKey = input.apiKey?.trim() || '';
  const requestModel = input.model?.trim() || '';

  if (hasRequestConfig) {
    if (!requestApiUrl || !requestApiKey) {
      throw new LlmConfigError(
        'A request-provided model configuration requires both an API URL and an API key.',
      );
    }
    return {
      apiUrl: parseEndpoint(requestApiUrl, 'The model endpoint', 400),
      apiKey: requestApiKey,
      model: requestModel || 'gpt-4.1-mini',
    };
  }

  const apiUrl = runtime.LLM_API_URL?.trim();
  const apiKey = runtime.LLM_API_KEY?.trim();
  const model = runtime.LLM_MODEL?.trim() || 'gpt-4.1-mini';
  if (!apiUrl || !apiKey) return null;
  return {
    apiUrl: parseEndpoint(apiUrl, 'The server-managed model endpoint', 500),
    apiKey,
    model,
  };
}
