import test from 'node:test';
import assert from 'node:assert/strict';
import { openRelease } from '../public/graded/release.mjs';

test('a portable split bundle runs from agenda through case export with code-point evidence', async () => {
  const id = 'd01:p001:s001',
    text = '🙂 Allow time for review.';
  const evidence = {
    sentence_id: id,
    start: 2,
    end: 24,
    quote: 'Allow time for review.',
  };
  const source = {
    id,
    doc_id: 'd01',
    parent_id: 'd01:p001',
    text,
    unit_kind: 'sentence',
    start: 0,
    end: 24,
    propositions: [
      {
        text: 'Ask for review time.',
        speaker: 'Buyer',
        modality: 'requested',
        polarity: 'positive',
        conditions: [{ sentence_id: id, quote: 'review' }],
        evidence: [evidence],
      },
    ],
  };
  const rows = {
    hierarchy_nodes: [
      { id: 'd01', type: 'document', filename: 'Minutes.txt' },
      { id: 'd01:p001', type: 'paragraph', parent_id: 'd01', text },
    ],
    sentences: [source],
    concepts: [{ concept_id: 'c1', label: 'Timing' }],
    functions: [],
    pair_reviews: [],
    semantic_edges: [],
    queries: [],
    counterfactual_index: [],
  };
  const manifest = {
    graph_id: 'shared-negotiation-v3',
    release_id: 'shared_graded_release_v3',
    created_at: 'synthetic-test',
    bundle_schema_version: 'semgraph-ui-bundle-1',
    source_schema_version: 'graded-1',
    offset_unit: 'unicode_code_point',
    offset_interval: '[start,end)',
    counts: Object.fromEntries(
      Object.entries(rows).map(([k, v]) => [k, v.length]),
    ),
    counterfactual_count: 0,
    counterfactual_status_counts: {},
  };
  const files = new Map([
    ['manifest.json', JSON.stringify(manifest)],
    ['data/metadata.json', '{"coverage":{}}'],
    ['provenance/quality_followups.json', '{"items":[]}'],
    [
      'data/indexes.json',
      JSON.stringify({
        concept_ids_by_sentence: { [id]: ['c1'] },
        sentence_ids_by_concept: { c1: [id] },
        query_ids_by_sentence: {},
      }),
    ],
  ]);
  for (const [name, items] of Object.entries(rows))
    files.set(
      'data/' + name + '.jsonl',
      items.map((v) => JSON.stringify(v)).join('\n'),
    );
  const query = await openRelease({
    text: async (path) => {
      assert.ok(files.has(path));
      return files.get(path);
    },
  });
  assert.equal((await query('source', { id })).row.text, text);
  assert.equal((await query('agenda'))[0].outlines[0].evidence[0].start, 2);
  assert.equal((await query('packet', { id })).anchor, id);
  const result = await query('case');
  assert.equal(result.snapshot.documents[0].visibility, 'only_me');
  assert.ok(
    result.assistantGraph.graph.arguments[0].qualifiers.includes(
      'Condition (' + id + '): review',
    ),
  );
  const old = (await query('catalog')).revision;
  files.set(
    'data/concepts.jsonl',
    JSON.stringify({ concept_id: 'c1', label: 'Review timing' }),
  );
  const updated = await openRelease({ text: async (path) => files.get(path) });
  assert.notEqual((await updated('catalog')).revision, old);
  assert.notEqual(
    (await updated('case')).snapshot.caseId,
    result.snapshot.caseId,
  );
  assert.equal(result.assistantGraph.graph.evidence[0].start, 3);
  assert.equal(result.snapshot.chunks[0].text.slice(3), evidence.quote);
  assert.deepEqual(result.snapshot.dialoguePrefix, []);
  assert.deepEqual((await query('neighbors', { id })).rows, []);
  assert.deepEqual((await query('case')).assistantGraph, result.assistantGraph);
});
