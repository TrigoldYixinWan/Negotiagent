import assert from 'node:assert/strict';
import test from 'node:test';
import {
  indexSemanticLinks,
  planMaskedArgumentArm,
} from '../lib/semantic-links.mjs';
import { buildArgumentGraph } from '../scripts/build-argument-graph.mjs';

const model = 'test-annotator';
const legacyMarker = 'private prior annotation and evaluation gold';
const graph = {
  sentences: [
    {
      id: 'legal',
      doc_id: 'd',
      text: '🧾 Legal: I reject releasing the bond before certification.',
      propositions: [{ text: legacyMarker }],
    },
    {
      id: 'finance',
      doc_id: 'd',
      text: 'Finance: Release the bond early to keep the contract on schedule.',
    },
    {
      id: 'contract',
      doc_id: 'd',
      text: 'Contract: Insurance certification is required before bond release.',
    },
    {
      id: 'operations',
      doc_id: 'd',
      text: 'Operations: The bond remains in escrow.',
    },
  ],
  semantic_edges: [{ id: legacyMarker }],
  functions: [{ id: legacyMarker }],
  argument_instances: [{ id: legacyMarker }],
  tasks: [{ gold: legacyMarker }],
  queries: [{ text: legacyMarker }],
  counterfactuals: [{ text: legacyMarker }],
};

const legalQuote = 'I reject releasing the bond before certification.';
const conditionQuote = 'Insurance certification is required';
const legalLink = {
  type: 'rejection',
  targetId: 'finance',
  sourceQuote: legalQuote,
  targetQuote: 'Release the bond early',
  actor: { label: 'Legal', sourceId: 'legal', quote: 'Legal' },
  targetKind: 'conclusion',
  conditions: [
    { sourceId: 'contract', quote: conditionQuote, appliesTo: 'source' },
  ],
};

function modelReply(items, link = legalLink) {
  return JSON.stringify({
    items: items.map(({ sourceId }) => {
      if (sourceId === 'legal')
        return { sourceId, status: 'linked', links: [link] };
      return {
        sourceId,
        status: sourceId === 'operations' ? 'unresolved' : 'none',
        links: [],
      };
    }),
  });
}

test('one annotation pass exposes only raw evidence and projects grounded argument fields', async () => {
  const calls = [];
  const built = await buildArgumentGraph({
    graph,
    model,
    generate: async (request) => {
      calls.push(request);
      const { items } = JSON.parse(request.user);
      return { text: modelReply(items) };
    },
  });

  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, model);
  const { items, sources } = JSON.parse(calls[0].user);
  assert.deepEqual(Object.keys(JSON.parse(calls[0].user)).sort(), [
    'items',
    'sources',
  ]);
  assert.ok(!calls[0].user.includes(legacyMarker));
  assert.ok(!calls[0].system.includes(legacyMarker));
  assert.deepEqual(
    sources.toSorted((a, b) => a.id.localeCompare(b.id)),
    graph.sentences
      .map(({ id, text }) => ({ id, text }))
      .toSorted((a, b) => a.id.localeCompare(b.id)),
  );
  assert.deepEqual(
    new Set(items.map(({ sourceId }) => sourceId)),
    new Set(graph.sentences.map(({ id }) => id)),
  );
  assert.ok(
    items
      .find(({ sourceId }) => sourceId === 'legal')
      .candidateIds.includes('finance'),
  );
  assert.equal(built.argument_build.status, 'complete');
  assert.deepEqual(built.argument_build.counts, {
    items: 4,
    linked: 1,
    none: 2,
    unresolved: 1,
    links: 1,
    failed: 0,
  });
  assert.deepEqual(
    Object.fromEntries(
      built.argument_build.outcomes.map(({ sourceId, status }) => [
        sourceId,
        status,
      ]),
    ),
    {
      legal: 'linked',
      finance: 'none',
      contract: 'none',
      operations: 'unresolved',
    },
  );
  assert.equal(built.argument_instances.length, 1);

  const index = indexSemanticLinks(built);
  const sourceIds = graph.sentences.map(({ id }) => id);
  const task = {
    allowedSourceIds: sourceIds,
    evidenceSourceIds: sourceIds,
    maskedSourcePairs: [['contract', 'operations']],
  };
  const enriched = planMaskedArgumentArm(index, task, {}, 'graph_links');
  const [link] = enriched.links;
  assert.equal(enriched.links.length, 1);
  assert.equal(link.from, 'legal');
  assert.equal(link.to, 'finance');
  assert.equal(link.type, 'rejection');
  assert.equal(link.directed, true);
  const [annotation] = link.annotations;
  assert.equal(annotation.targetKind, 'conclusion');
  assert.equal(annotation.actor, 'Legal');
  assert.equal(annotation.actorEvidence[0].quote, 'Legal');
  assert.equal(annotation.sourceAnchor.start, 9);
  assert.equal(annotation.sourceAnchor.quote, legalQuote);
  assert.equal(annotation.targetAnchor.quote, legalLink.targetQuote);
  assert.equal(annotation.conditions[0].quote, conditionQuote);
  assert.equal(annotation.conditions[0].appliesTo, 'source');

  const masked = planMaskedArgumentArm(
    index,
    { ...task, maskedSourcePairs: [['finance', 'legal']] },
    {},
    'graph_links',
  );
  assert.equal(masked.maskedLinkCount, 1);
  assert.deepEqual(masked.links, []);
  assert.deepEqual(masked.sources, enriched.sources);
});

test('an ungrounded quote fails only its focal item without another model call', async () => {
  let calls = 0;
  const built = await buildArgumentGraph({
    graph,
    model,
    generate: async ({ user }) => {
      calls += 1;
      const { items } = JSON.parse(user);
      return {
        text: modelReply(items, {
          ...legalLink,
          targetQuote: 'Finance approved the forged receipt',
        }),
      };
    },
  });

  assert.equal(calls, 1);
  assert.deepEqual(built.argument_instances, []);
  assert.equal(built.argument_build.status, 'partial');
  assert.deepEqual(built.argument_build.counts, {
    items: 4,
    linked: 0,
    none: 2,
    unresolved: 1,
    links: 0,
    failed: 1,
  });
  assert.equal(built.argument_build.outcomes.length, 4);
  assert.deepEqual(
    built.argument_build.outcomes.filter(({ status }) => status === 'failed'),
    [{ sourceId: 'legal', status: 'failed' }],
  );
  assert.equal(built.argument_build.batches[0].status, 'partial_output');
});
