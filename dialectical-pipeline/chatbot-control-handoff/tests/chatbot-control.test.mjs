import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { extractTranscriptHotspots } from '../src/core/point-scorer.mjs';
import {
  resolveSelectedCases,
  runChatbotControlExperiment,
} from '../src/run-chatbot-control.mjs';

const execFileAsync = promisify(execFile);
const BUNDLE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('rejects sealed dev and test splits', () => {
  assert.throws(() => resolveSelectedCases(['kyoto']), /sealed split/iu);
  assert.throws(() => resolveSelectedCases(['panama']), /sealed split/iu);
});

test('runs deterministic --fixture end-to-end and supports --replay-only with plain node', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'handoff-chatbot-fixture-'));
  try {
    const first = await runChatbotControlExperiment({
      fixture: true,
      outputDir: dir,
    });
    assert.equal(first.profiles.length, 3);
    assert.equal(first.cases.length, 1);
    assert.equal(first.results.length, 3);
    for (const row of first.results) {
      assert.equal(row.status, 'completed');
      const expectedPoints = row.mode === 'chatbot_long_context' ? 2 : 1;
      const expectedFaithfulness =
        row.mode === 'chatbot_long_context' ? 0.5 : 1;
      assert.equal(row.points, expectedPoints);
      assert.equal(row.groundedPoints, 1);
      assert.equal(row.faithfulness, expectedFaithfulness);
      assert.equal(row.matchedHotspots, 1);
      assert.equal(row.referenceHotspots, 2);
      assert.ok(row.weightedRecall > 0);
      assert.ok(row.f1 > 0);
    }

    const replayed = await runChatbotControlExperiment({
      fixture: true,
      outputDir: dir,
      replayOnly: true,
      async generate() {
        throw new Error('No generation call expected during --replay-only.');
      },
    });
    assert.deepEqual(replayed.summaryByProfile, first.summaryByProfile);

    const { stdout } = await execFileAsync(
      process.execPath,
      ['src/run-chatbot-control.mjs', '--fixture', '--output-dir', dir],
      { cwd: BUNDLE_ROOT },
    );
    const parsed = JSON.parse(stdout);
    assert.ok(parsed.long_context_default);
    assert.ok(parsed.long_context_matched4);
    assert.ok(parsed.hybrid_rag_matched4);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('unanchored or invalidly cited claims receive zero grounded hotspot credit', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'handoff-chatbot-ungrounded-'));
  try {
    const ungroundedGenerate = async () => ({
      text: JSON.stringify({
        points: [
          {
            text: 'Check inspection condition on Monday delivery.',
            citations: [
              { sourceId: 'buyer-memo', quote: 'NONEXISTENT_EXCERPT' },
            ],
          },
        ],
      }),
    });
    const report = await runChatbotControlExperiment({
      fixture: true,
      profiles: ['long_context_matched4'],
      outputDir: dir,
      generate: ungroundedGenerate,
    });
    const [row] = report.results;
    assert.equal(row.points, 1);
    assert.equal(row.invalidCitations, 1);
    assert.equal(row.groundedPoints, 0);
    assert.equal(row.faithfulness, 0);
    assert.equal(row.matchedHotspots, 0);
    assert.equal(row.f1, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('archived transcripts match SHA-256 manifest and resolve 100% of hotspot quotes', async (t) => {
  let manifestText;
  try {
    manifestText = await readFile(
      join(BUNDLE_ROOT, 'review-only', 'transcripts', 'TRANSCRIPTS_MANIFEST.json'),
      'utf8',
    );
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    t.skip('Requires the local review-only transcript archive');
    return;
  }
  const manifest = JSON.parse(manifestText);
  assert.equal(manifest.cases.length, 6);
  for (const row of manifest.cases) {
    const transcript = await readFile(join(BUNDLE_ROOT, row.txtPath), 'utf8');
    const digest = createHash('sha256').update(transcript).digest('hex');
    assert.equal(digest, row.txtSha256, row.caseKey);
    const { hotspots } = JSON.parse(
      await readFile(join(BUNDLE_ROOT, row.hotspotsPath), 'utf8'),
    );
    assert.equal(hotspots.length, row.hotspotsCount, row.caseKey);
    for (const h of hotspots) {
      const pattern = h.quote
        .trim()
        .split(/\s+/u)
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('\\s+');
      assert.ok(
        transcript.includes(h.quote) || new RegExp(pattern, 'u').test(transcript),
        `${row.caseKey} missing quote for ${h.id}`,
      );
    }
  }
});

test('extractTranscriptHotspots chunks, validates quotes, and deduplicates by max weight offline', async () => {
  const transcript = [
    'Opening discussion covered 20 percent minimum royalty on oil.',
    'Industry objected that NYMEX Cushing pricing exceeds realized prices.',
  ].join('\n');
  let calls = 0;
  const result = await extractTranscriptHotspots(transcript, {
    model: 'offline-test',
    maxInputBytes: 5000,
    maxHotspotsPerChunk: 6,
    maxTokens: 512,
    timeoutMs: 10000,
    workers: 1,
    retries: 0,
    async generate() {
      calls += 1;
      return {
        text: JSON.stringify({
          hotspots: [
            {
              label: '20% oil royalty minimum',
              weight: 2,
              quote: '20 percent minimum royalty on oil.',
            },
            {
              label: '20% oil royalty minimum!',
              weight: 3,
              quote: '20  percent  minimum royalty on oil.',
            },
          ],
        }),
      };
    },
  });
  assert.equal(calls, 1);
  assert.equal(result.chunkCount, 1);
  assert.equal(result.hotspots.length, 1);
  assert.equal(result.hotspots[0].id, 'h001');
  assert.equal(result.hotspots[0].weight, 3);
  assert.equal(result.hotspots[0].quote, '20 percent minimum royalty on oil.');
});
