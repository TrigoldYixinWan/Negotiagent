import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import {
  dialecticalFixture,
  fixtureEmbed,
  fixtureGenerate,
} from '../dialectical-pipeline/fixtures/dialectical-assistance.mjs';
import { trainAssistanceSelector } from '../dialectical-pipeline/run.mjs';
import {
  createCandidateAdjudicationPacket,
  freezeSelectionCandidates,
  validateFrozenCandidates,
} from '../dialectical-pipeline/selection/frozen-candidates.mjs';

function setup() {
  const fixture = dialecticalFixture();
  const [train, second, heldOut] = fixture.cases;
  return {
    cases: [train, second, heldOut],
    familySplits: {
      [train.snapshot.familyId]: 'train',
      [second.snapshot.familyId]: 'train',
      [heldOut.snapshot.familyId]: 'test',
    },
    budgets: fixture.config.budgets,
    builder: {
      model: fixture.config.model,
      generate: fixtureGenerate,
      options: fixture.config.graph,
    },
    embed: fixtureEmbed,
  };
}

function exampleReview(packet) {
  const reference = structuredClone(packet.referenceDraft);
  reference.calibration = {
    displayTextBytes: 1000,
    verificationUnits: 4,
    documentHops: 2,
  };
  for (const row of Object.values(reference.bySnapshot)) {
    row.hotspots = [{ id: 'independent-fixture-hotspot', weight: 1 }];
    row.assessments = row.assessments.map(({ id }) => ({
      id,
      grounded: true,
      actionable: id.includes('move'),
    }));
    row.hotspotMatches = row.assessments
      .filter(({ id }) => id.endsWith(':focus'))
      .map(({ id }) => ({
        atomId: id,
        hotspotId: 'independent-fixture-hotspot',
        score: 1,
      }));
  }
  return reference;
}

test('freezing emits separate blank adjudication, scopes to train and retains per-case partial status', async () => {
  const options = setup();
  const [, second, heldOut] = options.cases;
  const doc = second.snapshot.documents[1];
  doc.text = 'X'.repeat(Array.from(doc.text).length);
  const artifact = await freezeSelectionCandidates({
    ...options,
    workers: 2,
    builder: {
      ...options.builder,
      async generate(request) {
        if (request.user.includes('XXX'))
          throw new Error('test a failing case');
        return fixtureGenerate(request);
      },
    },
  });
  assert.deepEqual(
    Object.keys(artifact.bySnapshot),
    options.cases.slice(0, 2).map(({ snapshot }) => snapshot.snapshotId),
  );
  assert.equal(
    artifact.bySnapshot[second.snapshot.snapshotId].status,
    'partial_graph',
  );
  assert.equal(
    Object.hasOwn(artifact.bySnapshot, heldOut.snapshot.snapshotId),
    false,
  );
  const cacheCopy = JSON.parse(JSON.stringify(artifact));
  const ready = validateFrozenCandidates(cacheCopy, options);
  assert.equal(ready.size, 1);
  const packet = createCandidateAdjudicationPacket(cacheCopy);
  assert.equal(packet.cases.length, 2);
  const [first] = packet.cases;
  assert.ok(first.points.length > 0);
  assert.ok(
    first.points.every(
      ({ anchors }) =>
        anchors.length && anchors.every(({ quote }) => quote.length),
    ),
  );
  assert.equal(packet.referenceDraft.frozenCandidatesSha256, artifact.digest);
  const draft = packet.referenceDraft.bySnapshot[first.snapshotId];
  assert.equal(draft.candidateSha256, first.candidateSha256);
  assert.equal(draft.assessments.length, first.points.length);
  assert.ok(
    draft.assessments.every(
      ({ grounded, actionable }) => grounded === null && actionable === null,
    ),
  );
  assert.equal(
    Object.hasOwn(packet.referenceDraft.bySnapshot, second.snapshot.snapshotId),
    false,
  );
  assert.ok(!JSON.stringify(packet).includes('FUTURE-MARKER-PRIVATE'));
  assert.ok(!JSON.stringify(packet).includes('ROLE-MARKER-PRIVATE'));
});

test('Plan A reuses prepared points without model calls and rejects stale catalog bindings', async () => {
  const options = setup();
  const [train] = options.cases;
  const snapshotId = train.snapshot.snapshotId;
  const cache = JSON.parse(
    JSON.stringify(
      await freezeSelectionCandidates({ ...options, caseLimit: 1 }),
    ),
  );
  const packet = createCandidateAdjudicationPacket(cache);
  const reference = exampleReview(packet);
  const noModelCalls = () =>
    assert.fail('training must reuse the frozen cache');
  const inputs = {
    ...options,
    policies: { plan: 'A' },
    builder: { ...options.builder, generate: noModelCalls },
    embed: noModelCalls,
    rerank: noModelCalls,
    training: { iterations: 1, samples: 2 },
    frozenCandidates: cache,
    references: reference,
  };
  const fitted = await trainAssistanceSelector(inputs);
  assert.equal(fitted.policy.effective, 'A');
  assert.equal(fitted.policy.frozenCandidatesSha256, cache.digest);
  assert.equal(fitted.policy.scoredTrainSnapshots, 1);
  assert.deepEqual(fitted.trainedPolicy.trainingFamilyIds, [
    train.snapshot.familyId,
  ]);
  await assert.rejects(
    () =>
      trainAssistanceSelector({
        ...inputs,
        references: { ...reference, frozenCandidatesSha256: 'stale' },
      }),
    /cache digest/,
  );
  const stale = structuredClone(reference);
  stale.bySnapshot[snapshotId].candidateSha256 = 'stale';
  await assert.rejects(
    () => trainAssistanceSelector({ ...inputs, references: stale }),
    /ready frozen candidate entry/,
  );
  const tampered = structuredClone(cache);
  tampered.bySnapshot[snapshotId].prep.bundles[0].card.text += ' changed';
  await assert.rejects(
    () => trainAssistanceSelector({ ...inputs, frozenCandidates: tampered }),
    /content does not match/,
  );
  await assert.rejects(
    () =>
      trainAssistanceSelector({
        ...inputs,
        budgets: { ...inputs.budgets, maxBriefBytes: 800 },
      }),
    /configuration/,
  );
  const changed = structuredClone(options.cases);
  changed[0].snapshot.documents[1].text = 'X'.repeat(
    Array.from(changed[0].snapshot.documents[1].text).length,
  );
  await assert.rejects(
    () => trainAssistanceSelector({ ...inputs, cases: changed }),
    /source digest/,
  );
});

test('freeze CLI produces a usable artifact, and Plan A CLI requires the paired files', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'frozen-selection-test-'));
  try {
    const exec = promisify(execFile);
    const options = setup();
    const sources = new URL(
      '../dialectical-pipeline/fixtures/dialectical-assistance.mjs',
      import.meta.url,
    ).href;
    const adapter = join(directory, 'fixture-adapter.mjs');
    await writeFile(
      adapter,
      `export { fixtureGenerate as generate, fixtureEmbed as embed } from ${JSON.stringify(sources)};\n`,
    );
    const manifest = join(directory, 'manifest.json');
    await writeFile(
      manifest,
      JSON.stringify({
        cases: options.cases,
        familySplits: options.familySplits,
        config: {
          ...dialecticalFixture().config,
          selector: { plan: 'A' },
          training: { iterations: 1, samples: 2 },
        },
      }),
    );
    const output = join(directory, 'review');
    const { stdout } = await exec(process.execPath, [
      '--import',
      'tsx',
      'dialectical-pipeline/selection/freeze-candidates.mjs',
      '--input',
      manifest,
      '--adapter',
      adapter,
      '--output-dir',
      output,
      '--case-limit',
      '1',
    ]);
    const summary = JSON.parse(stdout);
    assert.equal(summary.casesByStatus.ready, 1);
    const packet = JSON.parse(await readFile(summary.reviewPacket, 'utf8'));
    const reference = join(directory, 'reviewed.json');
    await writeFile(reference, JSON.stringify(exampleReview(packet)));
    const args = [
      '--import',
      'tsx',
      'dialectical-pipeline/run.mjs',
      '--input',
      manifest,
      '--adapter',
      adapter,
      '--train-references',
      reference,
    ];
    await assert.rejects(
      () => exec(process.execPath, args),
      /paired --train-references/,
    );
    const result = await exec(process.execPath, [
      ...args,
      '--frozen-candidates',
      summary.frozenCandidates,
    ]);
    const report = JSON.parse(result.stdout);
    assert.equal(
      report.trainedPolicy.rewardSource,
      'train-split-downstream-utility',
    );
    assert.equal(report.trainedPolicy.trainingFamilyIds.length, 1);
    assert.equal(report.evaluations.length, 1);

    const isolatedManifest = JSON.parse(await readFile(manifest, 'utf8'));
    isolatedManifest.config.evaluationSplit = 'do-not-enter-evaluation';
    await writeFile(manifest, JSON.stringify(isolatedManifest));
    const { stdout: trained } = await exec(process.execPath, [
      ...args,
      '--frozen-candidates',
      summary.frozenCandidates,
      '--train-only',
    ]);
    const trainingReport = JSON.parse(trained);
    assert.equal(trainingReport.schemaVersion, 'plan-a-training-report-1');
    assert.equal(trainingReport.evaluationRuns, 0);
    assert.deepEqual(trainingReport.trainedPolicy, report.trainedPolicy);
    await assert.rejects(
      () =>
        exec(process.execPath, [
          ...args,
          '--frozen-candidates',
          summary.frozenCandidates,
          '--train-only',
          '--gold',
          'must-not-be-read.json',
        ]),
      /forbids evaluation or study inputs/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
