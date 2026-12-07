import assert from 'node:assert/strict';
import test from 'node:test';
import { planArgumentBatches } from '../lib/argument-context.mjs';

const fixture = [
  { id: 'd01:p001:s001', text: 'Immediately prior.' },
  { id: 'd02:p001:s001', text: 'Permit was signed.' },
  { id: 'd01:p001:s002', text: '🙂 ＰＥＲＭＩＴ COMMON common.\n' },
  { id: 'd03:p001:s001', text: 'common issue.' },
  { id: 'd01:p002:s001', text: 'Immediately following.' },
  { id: 'd01:p002:s002', text: 'Later shared COMMON.' },
  { id: 'd04:p001:s001', text: 'isolated passage' },
];

const byteCount = (batch) => Buffer.byteLength(JSON.stringify(batch));

test('raw candidates are balanced within documents and rank positive overlap by inverse unit frequency', () => {
  const graph = {
    sentences: fixture.map(({ id, text }) => ({ id, text, propositions: ['unused'] })),
    get semantic_edges() {
      throw new Error('The raw planner must not consult prior graph annotations.');
    },
  };
  const options = { maxLocal: 2, maxRemote: 1, maxUnitsPerBatch: 3 };
  const batches = planArgumentBatches(graph, options);
  const items = batches.flatMap((batch) => batch.items);
  assert.deepEqual(items.map(({ sourceId }) => sourceId), fixture.map(({ id }) => id));
  const focus = items.find(({ sourceId }) => sourceId === 'd01:p001:s002');
  assert.deepEqual(focus.candidateIds, [
    'd01:p001:s001', 'd01:p002:s001', 'd02:p001:s001',
  ]);
  assert.deepEqual(items.at(-1).candidateIds, []);
  assert.deepEqual(planArgumentBatches(graph, options), batches);

  const exactById = new Map(fixture.map((source) => [source.id, source]));
  for (const batch of batches) {
    assert.ok(batch.items.length <= 3);
    const sourceIds = new Set(batch.sources.map(({ id }) => id));
    assert.equal(sourceIds.size, batch.sources.length);
    for (const source of batch.sources) assert.deepEqual(source, exactById.get(source.id));
    for (const { sourceId, candidateIds } of batch.items) {
      assert.ok(!candidateIds.includes(sourceId));
      assert.equal(candidateIds.length, new Set(candidateIds).size);
      assert.ok([sourceId, ...candidateIds].every((id) => sourceIds.has(id)));
    }
  }
});

test('UTF-8 byte caps preserve whole units and reject oversized focal sources', () => {
  const graph = {
    sentences: ['a', 'b'].map((id) => ({ id, doc_id: 'doc', text: '🙂 Permit\n' })),
  };
  const expected = graph.sentences.map(({ id, text }) => ({
    items: [{ sourceId: id, candidateIds: [] }],
    sources: [{ id, text }],
  }));
  const limit = byteCount(expected[0]);
  assert.ok(limit > JSON.stringify(expected[0]).length);
  const batches = planArgumentBatches(graph, { maxInputBytes: limit });
  assert.deepEqual(batches, expected);
  assert.ok(batches.every((batch) => byteCount(batch) <= limit));
  assert.throws(
    () => planArgumentBatches(graph, { maxInputBytes: limit - 1 }),
    /Source unit cannot fit maxInputBytes: a/,
  );
});
