import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  cacheDir: 'node_modules/.vite-llm-tests',
  appType: 'custom',
  server: { middlewareMode: true, hmr: false },
});
const { requestLlmJson, requestLlmText } =
  await server.ssrLoadModule('/lib/llm-client.ts');
after(() => server.close());

const config = {
  apiUrl: 'https://example.com/v1/chat/completions',
  apiKey: 'test-secret',
  model: 'test-model',
};
const input = {
  stage: 'public synthesis',
  system: 'Combine all records.',
  user: 'COMPLETE_INPUT',
  maxTokens: 2500,
};

function completion(content, finishReason = 'stop', refusal) {
  return Response.json({
    choices: [{ finish_reason: finishReason, message: { content, refusal } }],
  });
}

async function withFetch(mock, run) {
  const original = globalThis.fetch;
  globalThis.fetch = mock;
  try {
    await run();
  } finally {
    globalThis.fetch = original;
  }
}

void test('truncated JSON is regenerated with more output space and the entire original input', async () => {
  const calls = [];
  await withFetch(
    async (_url, options) => {
      const body = JSON.parse(options.body);
      calls.push(body);
      // Even parseable JSON must be rejected when the provider says it was cut short.
      return calls.length === 1
        ? completion('{"incomplete":true}', 'length')
        : completion('{"facts":["complete"]}');
    },
    async () => {
      assert.deepEqual(await requestLlmJson(config, input), {
        facts: ['complete'],
      });
      assert.deepEqual(
        calls.map((call) => call.max_tokens),
        [2500, 5000],
      );
      for (const call of calls) {
        assert.deepEqual(call.response_format, { type: 'json_object' });
        assert.equal(call.messages[1].content, input.user);
        assert.match(call.messages[0].content, /Combine all records/);
      }
    },
  );
});

void test('invalid JSON retries without accepting code fences or salvaging partial objects', async () => {
  let calls = 0;
  await withFetch(
    async () =>
      completion(
        ++calls === 1 ? '```json\n{"partial":true}\n```' : '{"ok":true}',
      ),
    async () => {
      assert.deepEqual(await requestLlmJson(config, input), { ok: true });
      assert.equal(calls, 2);
    },
  );
});

void test('retries are bounded and report the failed stage', async () => {
  const budgets = [];
  await withFetch(
    async (_url, options) => {
      budgets.push(JSON.parse(options.body).max_tokens);
      return completion('{', 'length');
    },
    async () => {
      await assert.rejects(
        requestLlmJson(config, { ...input, maxTokens: 4000 }),
        /public synthesis:.*truncated/,
      );
      assert.deepEqual(budgets, [4000, 8000, 12000]);
    },
  );
});

void test('JSON arrays are rejected after three attempts', async () => {
  let calls = 0;
  await withFetch(
    async () => {
      calls++;
      return completion('[]');
    },
    async () => {
      await assert.rejects(
        requestLlmJson(config, input),
        /public synthesis:.*valid JSON object/,
      );
      assert.equal(calls, 3);
    },
  );
});

void test('persistent schema errors exhaust the same retry budget and report the exact field', async () => {
  let calls = 0;
  await withFetch(
    async () => {
      calls++;
      return completion('{"items":{}}');
    },
    async () => {
      await assert.rejects(
        requestLlmJson(config, {
          ...input,
          stage: 'agenda module',
          validate: (value) =>
            Array.isArray(value.items) ? null : 'items must be a JSON array.',
        }),
        /agenda module: items must be a JSON array/,
      );
      assert.equal(calls, 3);
    },
  );
});

void test('authentication and quota errors are not retried or echoed with provider secrets', async () => {
  for (const [status, code, explanation] of [
    [401, 'invalid_api_key', /API key was rejected/],
    [429, 'insufficient_quota', /insufficient quota/],
  ]) {
    let calls = 0;
    await withFetch(
      async () => {
        calls++;
        return Response.json(
          { error: { code, message: 'test-secret PRIVATE_SOURCE_TEXT' } },
          { status },
        );
      },
      async () => {
        await assert.rejects(requestLlmJson(config, input), (error) => {
          assert.match(error.message, explanation);
          assert.doesNotMatch(error.message, /test-secret|PRIVATE_SOURCE_TEXT/);
          return true;
        });
        assert.equal(calls, 1);
      },
    );
  }
});

void test('provider refusals and content filters are not retried', async () => {
  for (const [reason, refusal] of [
    ['content_filter', undefined],
    ['stop', 'refused'],
  ]) {
    let calls = 0;
    await withFetch(
      async () => {
        calls++;
        return completion('{}', reason, refusal);
      },
      async () => {
        await assert.rejects(requestLlmJson(config, input), /declined/);
        assert.equal(calls, 1);
      },
    );
  }
});

void test('ordinary text calls keep their fixed budget and do not enable JSON mode or retry', async () => {
  const calls = [];
  await withFetch(
    async (_url, options) => {
      calls.push(JSON.parse(options.body));
      return calls.length === 1
        ? completion('Plain text')
        : completion('partial', 'length');
    },
    async () => {
      assert.equal(await requestLlmText(config, input), 'Plain text');
      await assert.rejects(requestLlmText(config, input), /truncated/);
      assert.equal(calls.length, 2);
      for (const call of calls) {
        assert.equal(call.response_format, undefined);
        assert.equal(call.max_tokens, input.maxTokens);
      }
    },
  );
});

void test('HTML error responses produce a safe endpoint diagnosis', async () => {
  await withFetch(
    async () => new Response('<html>test-secret</html>', { status: 200 }),
    async () => {
      await assert.rejects(
        requestLlmJson(config, input),
        /non-JSON API response/,
      );
    },
  );
});
