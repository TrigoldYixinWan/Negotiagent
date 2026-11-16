import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { releaseRequest } from '../server/graded-release.mjs';
import { answerFromGraph } from '../lib/graded-chat.mjs';
import {
  codePointSlice,
  applySourceEdit,
  semanticArrow,
  validatedEffect,
} from '../public/graded/adapter.mjs';

test('source offsets, inverse and symmetric relations, and unknown effects survive projection', () => {
  assert.equal(codePointSlice('🙂 yes', 1, 5), ' yes');
  assert.equal(
    applySourceEdit('🙂 yes', {
      start: 2,
      old_text: 'yes',
      new_text: 'perhaps',
    }),
    '🙂 perhaps',
  );
  assert.deepEqual(
    semanticArrow({ source: 'A', target: 'B', direction: 'target_to_source' }),
    { from: 'B', to: 'A', directed: true },
  );
  assert.equal(
    semanticArrow({ source: 'A', target: 'B', direction: 'symmetric' })
      .directed,
    false,
  );
  assert.equal(validatedEffect({ status: 'unresolved' }), null);
});

const installed = existsSync(
  new URL(
    '../semantic-graph-pipeline/exports/shared_negotiation_graph_v3/manifest.json',
    import.meta.url,
  ),
);
const query = (op, args = {}) =>
  releaseRequest(new URLSearchParams({ op, ...args }));

test(
  'installed v3 release traverses sources, function targets, claims, screenings and worlds',
  { skip: !installed },
  async () => {
    const catalog = await query('catalog');
    assert.equal(catalog.documents.length, 15);
    assert.equal((await query('search')).total, 604);
    const agenda = await query('agenda', { doc: 'd10' });
    const exported = await query('case', { doc: 'd10' });
    const { parseSnapshot, parseMappingGraph, projectAgenda } =
      await import('../lib/negotiation-graph.ts');
    const snap = parseSnapshot(exported.snapshot),
      mapping = parseMappingGraph(exported.assistantGraph.graph);
    assert.ok(snap.documents.every((d) => d.visibility === 'public'));
    assert.deepEqual(
      projectAgenda(mapping).map((t) => t.topic),
      agenda.map((t) => t.label),
    );
    assert.ok(
      mapping.evidence.every(
        (e) =>
          snap.chunks
            .find((s) => s.id === e.chunkId)
            .text.slice(e.start, e.end) === e.quote,
      ),
    );
    assert.ok(!('referenceGraph' in exported));
    assert.ok(agenda.length > 0);
    assert.ok(
      agenda
        .flatMap((t) => t.outlines)
        .every((o) => o.id.startsWith('d10:') && o.evidence.length),
    );
    const source = await query('source', { id: 'd10:p021:s002' });
    assert.ok(
      source.acts.some((a) =>
        a.target_sentence_ids.some((id) => id !== source.row.id),
      ),
    );
    const edges = await query('neighbors', { id: source.row.id });
    assert.ok(
      edges.rows.some(
        (e) => e.arrow.from === source.row.id || e.arrow.to === source.row.id,
      ),
    );
    for (const lead of catalog.followups) {
      const p = await query('pair', {
        id: lead.latest_model_assessment.pair_id,
      });
      assert.ok(p.query.query_id);
      assert.ok(p.edges.length);
      const c = await query('comparison', { id: p.comparison.cf_id });
      assert.equal(c.record.status === 'validated', Boolean(c.effect));
    }
    await assert.rejects(
      query('source', { id: source.row.id, revision: 'another release' }),
      /Reopen/,
    );
  },
);

test('chat draws from the selected graph packet and rejects invented citations', async () => {
  const id = 'd01:p001:s001';
  const body = {
    question: 'What does the speaker request?',
    packet: {
      revision: 'fixture',
      anchor: id,
      paragraph: 'Time to review.',
      sources: [{ id, text: 'Time to review.' }],
    },
  };
  const result = await answerFromGraph(body, async (input) => {
    assert.equal(JSON.parse(input.user).packet.sources.length, 1);
    return JSON.stringify({
      answer: 'The speaker asks for review time.',
      sourceIds: [id],
    });
  });
  assert.deepEqual(result.sourceIds, [id]);
  await assert.rejects(
    answerFromGraph(body, async () =>
      JSON.stringify({ answer: 'See d02:p001:s002', sourceIds: [id] }),
    ),
    /verifiable/,
  );
});
