import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseTargetBatch,
  prepareTargetBatch,
} from '../scripts/semantic-link-refine-targets.mjs';

const sourceAnchor = { sentence_id: 'a', start: 0, end: 8, quote: 'I object' };
const graph = {
  sentences: [
    { id: 'a', text: 'I object to the asserted reason.' },
    { id: 'b', text: '📌 A permit exists, so Monday is approved.' },
    { id: 'c', text: 'Signed; pending; signed; pending.' },
  ],
  argument_instances: [
    {
      id: 'ab',
      from: 'a',
      to: 'b',
      directed: true,
      status: 'resolved',
      source_anchor: sourceAnchor,
    },
    {
      id: 'ac',
      from: 'a',
      to: 'c',
      directed: true,
      status: 'resolved',
      source_anchor: sourceAnchor,
    },
  ],
};

test('optional ICL batch binds one known target by Unicode offsets and preserves abstention', () => {
  const batch = prepareTargetBatch(graph, ['ab', 'ac']);
  const result = parseTargetBatch(
    JSON.stringify({
      targets: [
        { id: 'ac', kind: 'unknown', quote: null },
        { id: 'ab', kind: 'premise', quote: 'A permit exists' },
      ],
    }),
    batch.candidates,
  );
  assert.deepEqual(result, {
    attempted: 2,
    targets: [
      {
        id: 'ab',
        from: 'a',
        to: 'b',
        source_anchor: sourceAnchor,
        argument_target: {
          kind: 'premise',
          anchor: {
            sentence_id: 'b',
            start: 2,
            end: 17,
            quote: 'A permit exists',
          },
        },
      },
    ],
  });
});

test('optional ICL batch rejects missing, repeated or out-of-scope bindings', () => {
  const batch = prepareTargetBatch(graph, ['ab', 'ac']);
  assert.throws(() => prepareTargetBatch(graph, ['ab', 'ab']), /distinct/);
  assert.throws(
    () => parseTargetBatch('{"targets":[]}', batch.candidates),
    /entire batch/,
  );
  assert.throws(
    () =>
      parseTargetBatch(
        JSON.stringify({
          targets: [
            { id: 'ab', kind: 'premise', quote: 'A permit exists' },
            { id: 'ac', kind: 'inference', quote: 'pending' },
          ],
        }),
        batch.candidates,
      ),
    /ungrounded quote/,
  );
});
