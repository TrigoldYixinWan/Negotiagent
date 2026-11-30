import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';
import { createSubgraphControlView } from '../lib/subgraph-selector.mjs';

const server = await createServer({
  configFile: false,
  cacheDir: 'node_modules/.vite-skill-evolution-tests',
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, ws: false },
});
after(() => server.close());
const [pipeline, fixtures, configs, models, stores, matching, evaluation] =
  await Promise.all(
    [
      'pipeline',
      'fixtures',
      'config',
      'model',
      'store',
      'matching',
      'evaluation',
    ].map((name) => server.ssrLoadModule(`/lib/sandbox/${name}.ts`)),
  );

test('development reflection preserves immutable references and archives the improved skill', async () => {
  const base = await fixtures.createSyntheticFixture();
  const reflecting = base.cases.find(({ split }) => split === 'sandbox_dev');
  const validation = {
    ...reflecting,
    snapshot: {
      ...reflecting.snapshot,
      caseId: 'independent-development-case',
      scenarioId: 'other-family',
      sessionId: 'other-session',
    },
  };
  const store = new stores.MemoryResearchStore();
  await store.registerCases([...base.cases, validation], {
    ...base.manifest,
    entries: [
      ...base.manifest.entries,
      {
        caseId: validation.snapshot.caseId,
        scenarioId: validation.snapshot.scenarioId,
        sessionId: validation.snapshot.sessionId,
        split: validation.split,
      },
    ],
  });
  for (const record of base.records) {
    await store.putTask(record.task);
    await store.putPreference(record);
  }
  const assistant = new models.MockModelAdapter(
    (request) => ({
      graph: (request.system.includes('Connect verified agenda items only')
        ? fixtures.syntheticGraph
        : fixtures.flawedGraph)(request.input.snapshot),
    }),
    'evolution-offline-reader',
  );
  const config = configs.DEMO_CONFIG;
  const topicMatcher = new matching.DeterministicMatcher(config.mockSynonyms);
  const makeCase = (snapshot) => ({
    caseId: snapshot.caseId,
    config,
    assistant,
    critic: fixtures.createMockModel(),
    topicMatcher,
    argumentMatcher: topicMatcher,
    evidenceJudge: new evaluation.DeterministicEvidenceJudge(config),
  });
  const reflector = new models.MockModelAdapter((request) => {
    assert.equal(request.operation, 'skill_reflection');
    assert.deepEqual(Object.keys(request.input), [
      'stage',
      'currentInstruction',
      'scores',
      'failureFrequencies',
      'sampleCount',
    ]);
    assert.ok(!JSON.stringify(request).includes('FUTURE_ONLY'));
    assert.ok(
      !JSON.stringify(request.input).includes(reflecting.snapshot.caseId),
    );
    return {
      instruction: 'Connect verified agenda items only.',
      rationale: 'Improve evidence alignment.',
    };
  });
  const result = await pipeline.evolveSandboxSkills({
    store,
    reflectionCases: [makeCase(reflecting.snapshot)],
    validationCases: [makeCase(validation.snapshot)],
    reflector,
    timestamp: fixtures.FIXTURE_TIMESTAMP,
    iterations: 1,
    runPrefix: 'offline-evolution',
  });
  const [candidate] = result.audit;
  assert.equal(result.archive.length, 1);
  assert.equal(result.archive[0].skillId, candidate.skillId);
  const saved = await store.getSkill(candidate.skillId);
  assert.equal(saved.instructions.D2T, 'Connect verified agenda items only.');
  assert.deepEqual(saved.sourceRunIds, ['offline-evolution-0-0']);
  assert.equal(
    (await store.getRun('offline-evolution-1-1', 'development')).manifest
      .referenceVersion,
    (await store.getRun('offline-evolution-0-1', 'development')).manifest
      .referenceVersion,
  );

  const sameFamily = {
    ...validation.snapshot,
    caseId: 'same-family-alias',
    scenarioId: reflecting.snapshot.scenarioId,
  };
  const latest = await store.getDataset();
  await store.registerCases([{ ...validation, snapshot: sameFamily }], {
    ...latest,
    entries: [
      ...latest.entries,
      {
        caseId: sameFamily.caseId,
        scenarioId: sameFamily.scenarioId,
        sessionId: sameFamily.sessionId,
        split: 'sandbox_dev',
      },
    ],
  });
  await assert.rejects(
    pipeline.evolveSandboxSkills({
      store,
      reflectionCases: [makeCase(reflecting.snapshot)],
      validationCases: [makeCase(sameFamily)],
      reflector,
      timestamp: fixtures.FIXTURE_TIMESTAMP,
      iterations: 1,
      runPrefix: 'leaked-family',
    }),
    /disjoint scenario families/,
  );

  const anchor = {
    documentId: 'source-note',
    start: 0,
    end: 7,
    quote: 'private',
  };
  const bundle = {
    id: 'private-issue',
    sourceIds: ['private-sentence'],
    anchors: [anchor],
    requiredAnchors: [],
    hotspot: 1,
    action: 0.8,
    card: { text: 'private card text' },
  };
  const { view } = createSubgraphControlView(
    {
      snapshotId: 'snapshot',
      familyId: 'family',
      asOfTurn: 0,
      budgets: { maxCards: 1, maxSources: 2, maxBriefBytes: 80 },
      bundles: [bundle],
    },
    () => true,
  );
  const model = new models.MockModelAdapter((request) => {
    assert.equal(request.operation, 'subgraph_selection');
    assert.equal(request.promptVersion, saved.id);
    assert.match(request.system, /Connect verified agenda items only/);
    assert.doesNotMatch(JSON.stringify(request.input), /private|source-note/);
    return { priorities: { B000000: 1 } };
  });
  const selected = await pipeline.selectSubgraphsWithSkill(view, {
    skill: saved,
    model,
    generation: config.generation,
  });
  assert.deepEqual(selected.bundleIds, ['B000000']);
});
