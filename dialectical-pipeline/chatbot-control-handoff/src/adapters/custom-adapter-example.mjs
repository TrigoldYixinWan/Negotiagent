/**
 * Example HTTP LLM adapter for collaborators running custom models against the
 * chatbot control benchmark without needing the authenticated desktop Codex CLI.
 *
 * Usage:
 *   export OPENAI_API_KEY="sk-..."
 *   export OPENAI_BASE_URL="https://api.openai.com/v1" # optional
 *   node src/run-chatbot-control.mjs --adapter src/adapters/custom-adapter-example.mjs --model gpt-4o --scorer-model gpt-4o
 */

export async function generate({ model, system, user, maxTokens, signal }) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error('Set OPENAI_API_KEY before using custom-adapter-example.mjs.');
  }
  const baseUrl = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/u, '');
  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    signal,
    body: JSON.stringify({
      model,
      temperature: 0,
      max_tokens: maxTokens ?? 2048,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`HTTP ${response.status} from ${baseUrl}: ${detail.slice(0, 300)}`);
  }
  const data = await response.json();
  const text = data.choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error('Provider returned an empty message content string.');
  }
  return {
    text: text.trim(),
    usage: data.usage ?? null,
  };
}
