import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { webcrypto } from 'node:crypto';
import vm from 'node:vm';

const artifact = new URL('../../exports/shared_graded_v3_casebook.html', import.meta.url);
const script = new URL('../src/semgraph/review_assets/offline.js', import.meta.url);

test('the offline transport reads complete stages, follows cases and verifies original bytes without networking', async () => {
  const html = await readFile(artifact, 'utf8');
  const payload = html.split('<script type="application/json" id="casebook-data">')[1].split('</script>')[0];
  const ctx = vm.createContext({
    document: { getElementById: () => ({ textContent: payload, remove() {} }) },
    Blob, Response, DecompressionStream, TextDecoder, Uint8Array, atob, setTimeout,
    crypto: webcrypto,
  });
  vm.runInContext(await readFile(script, 'utf8'), ctx);
  const transport = ctx.pipelineOffline;
  const overview = await transport.api('/api/overview');
  assert.equal(overview.file_count, 5938);
  assert.equal((await transport.inventory()).length, 5938);
  for (const stage of overview.stages) {
    const first = await transport.api('/api/list', { stage: stage.id, limit: 100 });
    assert.equal(first.total, stage.count);
    const last = await transport.api('/api/list', { stage: stage.id, limit: 100, offset: Math.max(0, stage.count - 1) });
    assert.equal(last.rows.length, 1);
  }
  const pid = 'pair_83d4b74c7eef9e3118d6a597bb5a69797e03518c011f5a47fe9e3955dbaa75a7';
  const detail = await transport.api('/api/record', { stage: 'counterfactuals', id: pid });
  assert.equal(detail.comparison.status, 'validated');
  assert.equal(detail.comparison.raw_support_change, -1);
  assert.equal(detail.comparison.preserved_conditions[0], 'who settle their status voluntarily');
  const source = await transport.api('/api/record', { stage: 'extraction', id: 'd02:p023:s005' });
  assert.ok(source.sections.some(s => s.title === 'Full original paragraph'));
  assert.equal((await transport.api('/api/list', { stage: 'matching', q: 'd02:p023:s005' })).total, source.related_pair_count);
  const call = detail.links.find(l => l.stage === 'calls');
  assert.ok(call);
  const raw = await transport.api('/api/record', { stage: 'calls', id: call.id });
  assert.ok(raw.sections.find(s => s.title === 'Exact stage prompt').value.length > 100);
  assert.ok(raw.sections.find(s => s.title === 'Exact model input').value);
  const verified = await transport.verifyFile('sources/d02.txt');
  assert.equal(verified.bytes, 7180);
  const file = await transport.api('/api/record', { stage: 'files', id: 'b_paragraph_tasks.jsonl' });
  assert.equal(file.preview, '');
  assert.equal(file.record.bytes, 0);
  const invalid = await transport.api('/api/list', { stage: 'counterfactuals', status: 'invalid' });
  assert.equal(invalid.total, 49);
  const unresolved = await transport.api('/api/list', { stage: 'concepts', status: 'unresolved_exact_only' });
  assert.equal(unresolved.total, 7);
  assert.ok((await transport.api('/api/record', { stage: 'concepts', id: unresolved.rows[0].id })).record.original_unresolved_decision.reason);
});
