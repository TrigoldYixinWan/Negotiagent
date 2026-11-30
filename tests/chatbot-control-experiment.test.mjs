import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import {
  resolveSelectedCases,
  runChatbotControlExperiment,
} from '../dialectical-pipeline/experiments/chatbot-control/run-chatbot-control.mjs';

const execFileAsync = promisify(execFile);

test('chatbot control CLI rejects sealed dev and test splits', () => {
  assert.throws(() => resolveSelectedCases(['kyoto']), /sealed split/iu);
  assert.throws(() => resolveSelectedCases(['panama']), /sealed split/iu);
});

test('chatbot control experiment runs deterministic --fixture end-to-end and supports --replay-only', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'chatbot-control-fixture-'));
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
      [
        '--import',
        'tsx',
        'dialectical-pipeline/experiments/chatbot-control/run-chatbot-control.mjs',
        '--fixture',
        '--output-dir',
        dir,
      ],
      { cwd: process.cwd() },
    );
    const parsed = JSON.parse(stdout);
    assert.ok(parsed.long_context_default);
    assert.ok(parsed.long_context_matched4);
    assert.ok(parsed.hybrid_rag_matched4);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('unanchored or invalidly cited chatbot claims receive zero grounded hotspot credit', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'chatbot-control-ungrounded-'));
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
