import assert from 'node:assert/strict';
import test from 'node:test';
import {
  dialecticalFixture,
  fixtureEmbed,
  fixtureGenerate,
} from '../dialectical-pipeline/fixtures/dialectical-assistance.mjs';
import {
  createCandidateAdjudicationPacket,
  freezeSelectionCandidates,
} from '../dialectical-pipeline/selection/frozen-candidates.mjs';
import { prepareDownstreamUtility } from '../dialectical-pipeline/selection/downstream-utility.mjs';
import { scoreFrozenTrainingCandidates } from '../dialectical-pipeline/selection/transcript-scoring.mjs';

async function fixture({ split = 'train' } = {}) {
  const material = dialecticalFixture();
  const cases = material.cases.slice(0, 2);
  const familySplits = Object.fromEntries(
    cases.map(({ snapshot }) => [snapshot.familyId, split]),
  );
  const artifact = await freezeSelectionCandidates({
    cases,
    familySplits,
    split,
    builder: {
      model: 'fixture',
      generate: fixtureGenerate,
      options: material.config.graph,
    },
    embed: fixtureEmbed,
    budgets: material.config.budgets,
  });
  const reviewPacket = createCandidateAdjudicationPacket(artifact);
  return { artifact, familySplits, reviewPacket, rows: reviewPacket.cases };
}

const recordMarker = 'PRIVATE_RECORD_ONLY_NEGOTIATOR';
const quote = `${recordMarker} contests the inspection timetable.`;
const label = 'Disputed timing of the inspection';

function mock(opts = {}) {
  const calls = [];
  let active = 0;
  let maxActive = 0;
  async function generate(request) {
    const packet = JSON.parse(request.user);
    calls.push({
      packet,
      bytes:
        Buffer.byteLength(request.user) + Buffer.byteLength(request.system),
    });
    active++;
    maxActive = Math.max(active, maxActive);
    try {
      await new Promise((resolve) => setImmediate(resolve));
      let output;
      if (packet.stage === 'extract_hotspots') {
        assert.equal(Object.hasOwn(packet, 'points'), false);
        assert.equal(Object.hasOwn(packet, 'evidence'), false);
        output = {
          hotspots: packet.transcript.includes(quote)
            ? [{ label, weight: 3, quote }]
            : [],
        };
      } else if (packet.stage === 'rate_points') {
        assert.ok(packet.evidence.every((row) => row.id && row.quote));
        assert.ok(packet.points.every((row) => row.evidenceIds.length));
        assert.ok(!request.user.includes(recordMarker));
        assert.ok(!request.user.includes(label));
        output = {
          ratings: packet.points.map(({ id }, i) => ({
            id,
            grounded: true,
            actionable: i === 0,
          })),
        };
      } else {
        assert.equal(packet.stage, 'match_hotspots');
        assert.deepEqual(packet.hotspots, [{ id: 'h001', label }]);
        assert.ok(!request.user.includes(recordMarker));
        assert.equal(Object.hasOwn(packet, 'evidence'), false);
        output = {
          matches: packet.points.map(({ id }, i) => ({
            id,
            hotspotIds: i ? [] : ['h001'],
          })),
        };
      }
      return { text: JSON.stringify(opts.change?.(packet, output) ?? output) };
    } finally {
      active--;
    }
  }
  return { generate, calls, concurrency: () => maxActive };
}

test('transcript scoring keeps extraction, grounding, matching, and training text separate', async () => {
  const { artifact, familySplits, reviewPacket, rows } = await fixture();
  const transcriptsBySnapshot = new Map(
    rows.map(({ snapshotId }) => [snapshotId, quote]),
  );
  const api = mock();
  const progress = [];
  const checkpoints = [];
  const { reference, diagnostics } = await scoreFrozenTrainingCandidates({
    artifact,
    familySplits,
    reviewPacket,
    transcriptsBySnapshot,
    model: 'test-scorer',
    generate: api.generate,
    batchSize: 2,
    workers: 2,
    onProgress: (event) => progress.push(event),
    onCase: (event) => checkpoints.push(event),
  });
  assert.equal(reference.schemaVersion, 'train-downstream-utility-1');
  assert.equal(reference.frozenCandidatesSha256, artifact.digest);
  assert.ok(Object.values(reference.calibration).every((value) => value > 0));
  assert.equal(
    diagnostics.calibration.method,
    'training-plan-b-nearest-rank-p75',
  );
  assert.equal(diagnostics.status, 'llm_adjudicated');
  assert.equal(checkpoints.length, rows.length);
  assert.ok(!JSON.stringify(progress).includes(recordMarker));
  assert.ok(!JSON.stringify(reference).includes(recordMarker));
  assert.ok(!JSON.stringify(reference).includes(label));
  assert.ok(JSON.stringify(diagnostics).includes(recordMarker));
  assert.equal(api.concurrency(), 2);
  for (const { snapshotId, points } of rows) {
    const judged = reference.bySnapshot[snapshotId];
    assert.equal(
      judged.candidateSha256,
      artifact.bySnapshot[snapshotId].candidateSha256,
    );
    assert.deepEqual(judged.hotspots, [{ id: 'h001', weight: 3 }]);
    assert.deepEqual(
      judged.assessments.map(({ id }) => id),
      points.map(({ id }) => id),
    );
    assert.doesNotThrow(() =>
      prepareDownstreamUtility({
        ...artifact.bySnapshot[snapshotId],
        reference: judged,
        calibration: reference.calibration,
      }),
    );
  }
});

test('training-only identity and an explicitly selected subset are checked before model calls', async () => {
  const { rows, ...base } = await fixture();
  const [one, two] = rows.map(({ snapshotId }) => snapshotId);
  const generate = () =>
    assert.fail('model must not run when the scope is invalid');
  const input = {
    ...base,
    generate,
    model: 'test-scorer',
    transcriptsBySnapshot: { [one]: quote },
  };
  await assert.rejects(
    () => scoreFrozenTrainingCandidates(input),
    /needs its corresponding normalized transcript/,
  );
  await assert.rejects(
    () =>
      scoreFrozenTrainingCandidates({
        ...input,
        selectedSnapshotIds: [one],
        transcriptsBySnapshot: { [one]: quote, [two]: quote },
      }),
    /outside the selected train candidates/,
  );
  await assert.rejects(
    () =>
      scoreFrozenTrainingCandidates({
        ...input,
        selectedSnapshotIds: [one],
        familySplits: { ...input.familySplits, [rows[1].familyId]: 'dev' },
      }),
    /non-training family/,
  );
  await assert.rejects(
    () =>
      scoreFrozenTrainingCandidates({
        ...input,
        selectedSnapshotIds: [one],
        reviewPacket: { ...input.reviewPacket, cases: [] },
      }),
    /does not match/,
  );
  const dev = await fixture({ split: 'dev' });
  await assert.rejects(
    () => scoreFrozenTrainingCandidates({ ...input, ...dev }),
    /train-split frozen cache/,
  );
  const result = await scoreFrozenTrainingCandidates({
    ...input,
    selectedSnapshotIds: [one],
    generate: mock().generate,
  });
  assert.deepEqual(Object.keys(result.reference.bySnapshot), [one]);
  assert.deepEqual(result.diagnostics.unscoredSnapshotIds, [two]);
  assert.equal(result.reference.frozenCandidatesSha256, input.artifact.digest);
});

test('scoring preserves all large transcript characters and all requested point ratings', async () => {
  const { rows, ...base } = await fixture();
  const snapshotId = rows[0].snapshotId;
  const transcript = `${'🧪 Meeting body.\n'.repeat(200)}${quote}\n${'👩‍🔬 Agenda details.\n'.repeat(200)}`;
  const api = mock();
  const maxInputBytes = 3300;
  const { reference, diagnostics } = await scoreFrozenTrainingCandidates({
    ...base,
    transcriptsBySnapshot: { [snapshotId]: transcript },
    selectedSnapshotIds: [snapshotId],
    model: 'test-scorer',
    generate: api.generate,
    maxInputBytes,
    batchSize: 2,
  });
  const extractCalls = api.calls.filter(
    ({ packet }) => packet.stage === 'extract_hotspots',
  );
  assert.ok(extractCalls.length > 1);
  assert.equal(
    extractCalls.map(({ packet }) => packet.transcript).join(''),
    transcript,
  );
  assert.ok(api.calls.every(({ bytes }) => bytes <= maxInputBytes));
  assert.equal(
    reference.bySnapshot[snapshotId].assessments.length,
    rows[0].points.length,
  );
  assert.equal(
    diagnostics.bySnapshot[snapshotId].transcriptChunks,
    extractCalls.length,
  );
});

test('malformed hotspot quotes, incomplete ratings, and unknown matches never become labels', async () => {
  const { rows, ...base } = await fixture();
  const snapshotId = rows[0].snapshotId;
  const settings = {
    ...base,
    model: 'test-scorer',
    selectedSnapshotIds: [snapshotId],
    transcriptsBySnapshot: { [snapshotId]: quote },
    retries: 0,
    onCase: () =>
      assert.fail('failed scoring must not produce a case checkpoint'),
  };
  const invalid = [
    (packet, out) =>
      packet.stage === 'extract_hotspots'
        ? { hotspots: [{ label, weight: 3, quote: 'not in the transcript' }] }
        : out,
    (packet, out) =>
      packet.stage === 'rate_points' ? { ratings: out.ratings.slice(1) } : out,
    (packet, out) =>
      packet.stage === 'match_hotspots'
        ? {
            matches: out.matches.map((row) => ({
              ...row,
              hotspotIds: ['h999'],
            })),
          }
        : out,
  ];
  for (const change of invalid) {
    await assert.rejects(
      () =>
        scoreFrozenTrainingCandidates({
          ...settings,
          generate: mock({ change }).generate,
        }),
      /complete valid response/,
    );
  }
});
