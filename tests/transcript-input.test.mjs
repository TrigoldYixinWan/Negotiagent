import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { prepareReviewIndex } from '../dialectical-pipeline/pilot/prepare-review-index.mjs';
import { loadReviewTranscripts } from '../dialectical-pipeline/pilot/transcript-input.mjs';

const materials = new URL(
  '../dialectical-pipeline/training_materials/',
  import.meta.url,
);
const json = async (url) => JSON.parse(await readFile(url, 'utf8'));

test('review transcript intake checks provenance and explicit training scope without serializing raw text', async (t) => {
  const parent = await mkdtemp(join(tmpdir(), 'dialectical-review-test-'));
  const root = join(parent, 'review-only');
  const indexPath = join(root, 'review-index.json');
  const textName = 'synthetic-test-rendering.txt';
  const textPath = join(root, textName);
  t.after(async () => {
    await Promise.all(
      [indexPath, join(root, 'review-index.md'), textPath].map((file) =>
        unlink(file).catch((error) => {
          if (error.code !== 'ENOENT') throw error;
        }),
      ),
    );
    await rmdir(root);
    await rmdir(parent);
  });

  const manifest = await json(new URL('prepared/manifest.json', materials));
  const splits = await json(new URL('pilot-family-splits.json', materials));
  delete splits.sandboxFamilySplits;
  const index = await prepareReviewIndex({ out: root });
  const row = index.cases.find(({ caseId }) => caseId.startsWith('epa-'));
  const args = { manifest, splits, indexPath };
  await assert.rejects(
    () => loadReviewTranscripts(args),
    /no locally saved official source file/,
  );
  await assert.rejects(
    () => loadReviewTranscripts({ ...args, familyIds: [row.familyId] }),
    /all three/,
  );
  await assert.rejects(
    () => loadReviewTranscripts({ ...args, allowSubset: true }),
    /explicit familyIds/,
  );

  const body = Buffer.from('SYNTHETIC REVIEW MARKER\nOne Unicode test ✓.');
  await writeFile(textPath, body);
  const official = row.links.find(({ role }) => role === 'record').url;
  row.file = {
    status: 'saved',
    role: 'record',
    sourceUrl: official,
    finalUrl: 'https://example.test/synthetic-rendering',
    contentType: 'text/plain; charset=utf-8',
    file: textName,
    bytes: body.length,
    sha256: createHash('sha256').update(body).digest('hex'),
    acquisition: 'official-source-text-rendering',
  };
  await writeFile(indexPath, JSON.stringify(index));
  const scoped = { ...args, familyIds: [row.familyId], allowSubset: true };
  const [loaded] = await loadReviewTranscripts(scoped);
  assert.equal(loaded.scope, 'diagnostic-subset');
  assert.equal(loaded.pageBoundaryMode, 'single-text-document');
  assert.equal(loaded.originalPageCount, null);
  assert.equal(loaded.pages[0].text, body.toString('utf8'));
  assert.equal(loaded.pages[0].pageNumber, 1);
  assert.doesNotMatch(JSON.stringify(loaded), /SYNTHETIC REVIEW MARKER/);
  assert.equal(loaded.provenance.declaredIntegrityVerified, true);

  const originalDigest = row.file.sha256;
  row.file.sha256 = '0'.repeat(64);
  await writeFile(indexPath, JSON.stringify(index));
  await assert.rejects(() => loadReviewTranscripts(scoped), /SHA-256 differ/);
  row.file.sha256 = originalDigest;
  row.file.file = '../outside.txt';
  await writeFile(indexPath, JSON.stringify(index));
  await assert.rejects(
    () => loadReviewTranscripts(scoped),
    /leaves the review-only directory/,
  );
  row.file.file = textName;
  row.record.recordKind = 'unrelated meeting';
  await writeFile(indexPath, JSON.stringify(index));
  await assert.rejects(
    () => loadReviewTranscripts(scoped),
    /does not match the canonical case and target record/,
  );
});
