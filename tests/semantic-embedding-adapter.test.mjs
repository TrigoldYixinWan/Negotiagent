import assert from 'node:assert/strict';
import test from 'node:test';
import { createEmbeddingAdapter } from '../scripts/semantic-link-chat-adapter.mjs';

const config = {
  apiUrl: 'https://example.test/v1/embeddings',
  model: 'frozen',
  batchSize: 2,
};

test('embedding adapter restores index order across bounded batches', async () => {
  const bodies = [];
  const embed = createEmbeddingAdapter(config, async (url, request) => {
    assert.equal(url, config.apiUrl);
    assert.equal(request.headers.Authorization, undefined);
    assert.ok(request.signal instanceof AbortSignal);
    const body = JSON.parse(request.body);
    assert.equal(body.model, 'frozen');
    bodies.push(body.input);
    return Response.json({
      data: body.input
        .map((value, index) => ({
          index,
          embedding: [Number(value), 1],
        }))
        .reverse(),
    });
  });
  assert.deepEqual(await embed(['1', '2', '3']), [
    [1, 1],
    [2, 1],
    [3, 1],
  ]);
  assert.deepEqual(bodies, [['1', '2'], ['3']]);
});

test('embedding adapter rejects malformed indices and does not expose provider bodies', async () => {
  const duplicate = createEmbeddingAdapter(config, async () =>
    Response.json({
      data: [
        { index: 0, embedding: [1] },
        { index: 0, embedding: [2] },
      ],
    }),
  );
  await assert.rejects(
    duplicate(['one', 'two']),
    /inconsistent vector indices/,
  );
  const providerError = createEmbeddingAdapter(
    { ...config, apiKey: 'fixture-secret' },
    async (_, { headers }) => {
      assert.equal(headers.Authorization, 'Bearer fixture-secret');
      return Response.json({ error: 'fixture-secret' }, { status: 401 });
    },
  );
  await assert.rejects(providerError(['one']), {
    message: 'The embedding endpoint returned HTTP 401.',
  });
});
