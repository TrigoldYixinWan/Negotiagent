import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  cacheDir: 'node_modules/.vite-sandbox-tests',
  appType: 'custom',
  server: { middlewareMode: true, hmr: false },
});
const load = (path) => server.ssrLoadModule(path);
const [
  domain,
  fixtures,
  preferences,
  referenceModule,
  evaluation,
  matching,
  pipeline,
  storeModule,
  configModule,
  feedbackModule,
  splitModule,
  accessModule,
  modelModule,
  d1Module,
  taskModule,
  skillModule,
  navigation,
] = await Promise.all(
  [
    '/lib/negotiation-graph.ts',
    '/lib/sandbox/fixtures.ts',
    '/lib/sandbox/preferences.ts',
    '/lib/sandbox/reference.ts',
    '/lib/sandbox/evaluation.ts',
    '/lib/sandbox/matching.ts',
    '/lib/sandbox/pipeline.ts',
    '/lib/sandbox/store.ts',
    '/lib/sandbox/config.ts',
    '/lib/sandbox/feedback.ts',
    '/lib/sandbox/splits.ts',
    '/lib/sandbox/access.ts',
    '/lib/sandbox/model.ts',
    '/lib/sandbox/d1-store.ts',
    '/lib/task-graph.ts',
    '/lib/assistant-skill.ts',
    '/lib/graph-navigation.ts',
  ].map(load),
);
const originalFetch = globalThis.fetch;
globalThis.fetch = async () => {
  throw new Error('Sandbox tests must not use the network.');
};
after(async () => {
  globalThis.fetch = originalFetch;
  await server.close();
});
const config = configModule.DEMO_CONFIG,
  timestamp = fixtures.FIXTURE_TIMESTAMP;
const fixture = await fixtures.createSyntheticFixture();
const memory = await preferences.buildPreferenceMemory(
  fixture.records,
  fixture.manifest,
  config,
  timestamp,
);
const reference = await new referenceModule.ReferenceBuilder(
  fixtures.createMockModel(),
  config,
).build(
  {
    snapshot: fixture.snapshot,
    demonstrations: preferences.buildCriticContext(
      memory,
      { snapshot: fixture.snapshot },
      config,
    ),
    preferenceMemoryVersion: memory.version,
  },
  timestamp,
);
const matcher = new matching.DeterministicMatcher(config.mockSynonyms);
const judge = new evaluation.DeterministicEvidenceJudge(config);
const evaluate = (graph, snapshot = fixture.snapshot, ref = reference) =>
  evaluation.evaluateGraphs({
    snapshot,
    reference: ref,
    assistant: { ...fixture.goodAssistant, caseId: snapshot.caseId, graph },
    config,
    topicMatcher: matcher,
    argumentMatcher: matcher,
    evidenceJudge: judge,
  });
const good = await evaluate(fixture.goodAssistant.graph);
async function seededStore() {
  const store = new storeModule.MemoryResearchStore();
  await store.registerCases(fixture.cases, fixture.manifest);
  for (const r of fixture.records) {
    await store.putTask(r.task);
    await store.putPreference(r);
  }
  return store;
}
const run = (
  store,
  variant = 'good',
  runId = `run-${variant}`,
  assistant = fixtures.createMockModel(variant),
) =>
  pipeline.runSandbox({
    store,
    caseId: fixture.snapshot.caseId,
    runId,
    timestamp,
    mode: 'development',
    config,
    critic: fixtures.createMockModel(),
    assistant,
    topicMatcher: matcher,
    argumentMatcher: matcher,
    evidenceJudge: judge,
  });

void test('future turns and unavailable documents never enter current model input', async () => {
  const future = fixture.cases[2].futureTurns[0];
  const created = domain.createCaseSnapshot({
    ...fixture.snapshot,
    documents: [
      ...fixture.snapshot.documents,
      {
        ...fixture.snapshot.documents[0],
        id: 'future-doc',
        availableAtTurn: 9,
      },
    ],
    chunks: [
      ...fixture.snapshot.chunks,
      {
        id: 'future-chunk',
        documentId: 'future-doc',
        position: 0,
        text: 'FUTURE DOCUMENT SECRET',
      },
    ],
    dialogue: [...fixture.snapshot.dialoguePrefix, future],
  });
  assert.equal(created.futureTurns.length, 1);
  assert.equal(created.snapshot.documents.length, 3);
  const model = fixtures.createMockModel();
  await taskModule.generateAssistantGraph(created.snapshot, model, config);
  assert.doesNotMatch(
    JSON.stringify(model.calls),
    /FUTURE_ONLY|FUTURE DOCUMENT/,
  );
  assert.throws(
    () =>
      domain.parseSnapshot({
        ...fixture.snapshot,
        dialoguePrefix: [...fixture.snapshot.dialoguePrefix, future],
      }),
    /Future information/,
  );
  assert.throws(
    () => domain.parseSnapshot({ ...fixture.snapshot, futureTurns: [future] }),
    /unexpected fields/,
  );
});
void test('ReferenceBuilder rejects AssistantGraph at runtime before any model request', async () => {
  const model = fixtures.createMockModel(),
    builder = new referenceModule.ReferenceBuilder(model, config);
  await assert.rejects(
    builder.build(
      {
        snapshot: fixture.snapshot,
        demonstrations: [],
        preferenceMemoryVersion: 'none',
        assistantGraph: fixture.goodAssistant,
      },
      timestamp,
    ),
    /unexpected fields/,
  );
  assert.equal(model.calls.length, 0);
  await assert.rejects(
    builder.build(
      {
        snapshot: { ...fixture.snapshot, assistantOutput: 'contamination' },
        demonstrations: [],
        preferenceMemoryVersion: 'none',
      },
      timestamp,
    ),
    /unexpected fields/,
  );
});
void test('reference is durably written and read before task generation and evaluation', async () => {
  const store = await seededStore(),
    underlying = fixtures.createMockModel();
  const spy = {
    identifier: 'order-check',
    cacheIdentity: 'order-check',
    complete: async (request) => {
      assert.ok(store.operations.includes('reference_persisted'));
      return underlying.complete(request);
    },
  };
  const result = await run(store, 'good', 'order-run', spy);
  assert.deepEqual(store.operations, ['reference_persisted', 'run_persisted']);
  assert.ok(await store.getReference(result.manifest.referenceVersion));
  assert.equal(
    (await store.getRun('order-run')).manifest.snapshotHash,
    await domain.contentHash(fixture.snapshot),
  );
  const broken = await seededStore();
  broken.putReference = async () => {};
  await assert.rejects(run(broken), /must be persisted/);
});
void test('assistant-facing source has no research repository or reference-read dependency', async () => {
  for (const file of [
    'lib/task-graph.ts',
    'lib/prepared-graph.ts',
    'app/api/chat/route.ts',
    'app/api/live-session/chat/route.ts',
    'app/api/live-session/route.ts',
    'app/session/page.tsx',
  ]) {
    const source = await readFile(
      new URL(`../${file}`, import.meta.url),
      'utf8',
    );
    assert.doesNotMatch(
      source,
      /sandbox\/(?:d1-store|store|reference|pipeline)|sandbox_references|sandbox_future_dialogue|sandbox_runs|\/api\/sandbox/,
    );
  }
});
void test('researcher and optimizer access are separate and disabled by default', async () => {
  const researcher = 'researcher-token-for-offline-tests-12345',
    optimizer = 'optimizer-token-for-offline-tests-67890';
  const request = (token) =>
    new Request('http://localhost/api/sandbox', {
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
  assert.equal(
    (await accessModule.authorizeSandbox(request(), {})).status,
    404,
  );
  const runtime = {
    SANDBOX_ENABLED: 'true',
    SANDBOX_RESEARCH_TOKEN: researcher,
    SANDBOX_OPTIMIZER_TOKEN: optimizer,
  };
  assert.equal(
    (await accessModule.authorizeSandbox(request(), runtime)).status,
    401,
  );
  assert.equal(
    (await accessModule.authorizeSandbox(request(optimizer), runtime)).status,
    401,
  );
  assert.equal(
    (
      await accessModule.authorizeSandbox(
        request(researcher),
        runtime,
        'optimizer',
      )
    ).status,
    401,
  );
  assert.equal(
    await accessModule.authorizeSandbox(request(researcher), runtime),
    null,
  );
  assert.equal(
    await accessModule.authorizeSandbox(
      request(optimizer),
      runtime,
      'optimizer',
    ),
    null,
  );
});
void test('optimizer output cannot contain hidden IDs, document contents, future turns or reference text', () => {
  const report = structuredClone(good),
    secret = 'HIDDEN_SENTINEL_9347';
  report.caseId = secret;
  report.snapshot.caseId = secret;
  report.snapshot.chunks[0].text = secret;
  report.reference.graph.topics[0].label = secret;
  report.futureTurns = [{ text: secret }];
  report.failures.push({ category: secret, detail: secret, nodeId: secret });
  report.failures.push({
    category: 'invalid_quote',
    detail: secret,
    nodeId: secret,
  });
  report.scores.overall = NaN;
  const output = feedbackModule.toOptimizerFeedback(report),
    serialized = JSON.stringify(output);
  assert.doesNotMatch(
    serialized,
    /HIDDEN_SENTINEL|FUTURE_ONLY|caseId|reference|snapshot|matrix|document/,
  );
  assert.deepEqual(Object.keys(output).sort(), [
    'failureFrequencies',
    'recommendations',
    'schemaVersion',
    'scores',
  ]);
  assert.equal(output.failureFrequencies.invalid_quote, 1);
  assert.equal(output.scores.overall, 0);
});
void test('CUSTOM C yields first-class C>A and C>B examples; ties do not invent winners', async () => {
  const examples = memory.collections.D2T;
  assert.equal(examples.length, 2);
  assert.deepEqual(examples[0].preferred, examples[1].preferred);
  assert.ok(examples.every((e) => e.humanCorrection));
  assert.notDeepEqual(examples[0].rejected, examples[1].rejected);
  const record = structuredClone(fixture.records[0]);
  record.choice = 'TIE';
  delete record.customCandidate;
  const tied = await preferences.buildPreferenceMemory(
    [record],
    fixture.manifest,
    config,
    timestamp,
  );
  assert.equal(tied.collections.D2T.length, 0);
});
void test('memory uses validated preference_train data only, with same-scenario exclusion', async () => {
  assert.equal(memory.collections.T2A.length, 1);
  assert.equal(memory.collections.A2E.length, 1);
  const own = preferences.retrievePreferenceExamples(
    memory,
    'D2T',
    fixture.records[0].task.context,
    10,
  );
  assert.equal(own.length, 0);
  const pending = structuredClone(fixture.records[0]);
  pending.validation = 'pending';
  const mem = await preferences.buildPreferenceMemory(
    [pending],
    fixture.manifest,
    config,
    timestamp,
  );
  assert.equal(mem.collections.D2T.length, 0);
});
void test('preference tasks freeze their configurable reason taxonomy', async () => {
  const customConfig = {
    ...config,
    version: 'custom-taxonomy-v1',
    reasonTags: ['research_specific'],
  };
  const task = await preferences.generatePreferenceTask(
    fixtures.createMockModel(),
    customConfig,
    {
      id: 'custom-taxonomy',
      stage: 'D2T',
      context: fixture.records[0].task.context,
      split: 'preference_train',
      timestamp,
    },
  );
  const record = preferences.createPreferenceRecord(
    task,
    {
      id: 'custom-taxonomy-record',
      choice: 'A',
      reasonTags: ['research_specific'],
      annotatorId: 'researcher',
      validation: 'validated',
      audit: 'ACCEPT',
    },
    config,
    timestamp,
  );
  const exported = await preferences.buildPreferenceMemory(
    [record],
    fixture.manifest,
    config,
    timestamp,
  );
  assert.deepEqual(exported.collections.D2T[0].reasonTags, [
    'research_specific',
  ]);
});
void test('missing reference topics reduce D2T coverage', async () => {
  const graph = structuredClone(fixture.goodAssistant.graph);
  graph.topics.pop();
  const result = await evaluate(graph);
  assert.ok(result.topics.coverage < good.topics.coverage);
  assert.ok(result.failures.some((f) => f.category === 'missing_topic'));
});
void test('correct topics with incorrect arguments reduce T2A and identify structural errors', async () => {
  const graph = structuredClone(fixture.goodAssistant.graph);
  graph.arguments[0].claim =
    'Purchase satellites for unrelated lunar navigation.';
  graph.arguments[1].stance = 'oppose';
  graph.arguments[1].relation = 'rebuttal';
  graph.arguments[1].topicIds = ['delivery'];
  const result = await evaluate(graph);
  assert.equal(result.scores.S_D2T, 1);
  assert.ok(result.scores.S_T2A < 1);
  for (const category of ['wrong_topic', 'wrong_stance', 'wrong_relation'])
    assert.ok(result.failures.some((f) => f.category === category));
});
void test('fabricated evidence has zero grounding even with correct topics and arguments', async () => {
  const graph = structuredClone(fixture.goodAssistant.graph);
  graph.evidence.forEach((e) => {
    e.quote = 'Invented source claim';
  });
  const result = await evaluate(graph);
  assert.equal(result.scores.S_T2A, 1);
  assert.equal(result.scores.S_A2E, 0);
  assert.ok(result.evidence.grounding.every((e) => e.score === 0));
});
void test('missing documents or chunks force evidence grounding to zero', async () => {
  const graph = structuredClone(fixture.goodAssistant.graph);
  graph.evidence.forEach((e) => {
    e.documentId = 'missing';
  });
  const result = await evaluate(graph);
  assert.equal(result.scores.S_A2E, 0);
  assert.ok(result.failures.some((f) => f.category === 'missing_source'));
});
void test('valid quotes with implausible evidence relations receive no grounding credit', async () => {
  const graph = structuredClone(fixture.goodAssistant.graph);
  graph.evidence.forEach((e) => {
    e.relation = 'refutes';
  });
  const result = await evaluate(graph);
  assert.equal(result.scores.S_A2E, 0);
});
void test('semantic paraphrases and acceptable reference alternatives match', async () => {
  const graph = structuredClone(fixture.goodAssistant.graph);
  graph.topics[0].label = 'Shipment schedule';
  graph.topics[1].label = 'Cost limit';
  assert.equal((await evaluate(graph)).scores.S_D2T, 1);
});
void test('duplicate assistant nodes cannot gain repeated credit and reduce precision', async () => {
  const graph = structuredClone(fixture.goodAssistant.graph);
  graph.topics.push({ ...graph.topics[0], id: 'duplicate' });
  graph.arguments.push({ ...graph.arguments[0], id: 'duplicate-argument' });
  const result = await evaluate(graph);
  assert.equal(result.topics.coverage, 1);
  assert.ok(result.topics.precision < 1);
  assert.ok(result.arguments.precision < 1);
  assert.equal(result.topics.matches.length, 2);
  assert.equal(result.arguments.matches.length, 3);
});
void test('assignment is globally maximum weight and deterministic', () => {
  const matrix = [
      [0.9, 0.8],
      [0.85, 0.1],
    ],
    matches = matching.maximumWeightMatching(matrix, 2, 0);
  assert.equal(
    matches.reduce((sum, m) => sum + m.score, 0),
    1.65,
  );
  assert.deepEqual(matches, matching.maximumWeightMatching(matrix, 2, 0));
});
void test('split checker detects scenario or session leakage across different turn snapshots', () => {
  for (const key of ['scenarioId', 'sessionId']) {
    const manifest = structuredClone(fixture.manifest);
    manifest.entries[2][key] = manifest.entries[0][key];
    assert.throws(() => splitModule.validateDatasetSplits(manifest), /leakage/);
  }
});
void test('final_test import and read require explicit final-evaluation mode', async () => {
  const store = new storeModule.MemoryResearchStore(),
    c = structuredClone(fixture.cases[2]);
  c.split = 'final_test';
  const manifest = {
    version: 'final-test-fixture',
    entries: [{ ...fixture.manifest.entries[2], split: 'final_test' }],
  };
  await assert.rejects(store.registerCases([c], manifest), /final-evaluation/);
  await store.registerCases([c], manifest, 'final-evaluation');
  await assert.rejects(
    store.loadCase(c.snapshot.caseId, 'development'),
    /final-evaluation/,
  );
  assert.equal(
    (await store.loadCase(c.snapshot.caseId, 'final-evaluation')).futureTurns
      .length,
    0,
  );
  const finalRun = await pipeline.runSandbox({
    store,
    caseId: c.snapshot.caseId,
    runId: 'final-run',
    timestamp,
    mode: 'final-evaluation',
    config,
    critic: fixtures.createMockModel(),
    assistant: fixtures.createMockModel(),
    topicMatcher: matcher,
    argumentMatcher: matcher,
    evidenceJudge: judge,
  });
  await assert.rejects(store.getRun('final-run'), /final-evaluation/);
  assert.equal(
    (await store.getRun('final-run', 'final-evaluation')).manifest
      .referenceVersion,
    finalRun.manifest.referenceVersion,
  );
});
void test('complete mock pipeline is offline, traceable and deterministic across repeats', async () => {
  const store = await seededStore(),
    first = await run(store, 'good', 'repeat-1'),
    second = await run(store, 'good', 'repeat-2'),
    flawed = await run(store, 'flawed', 'repeat-flawed');
  assert.deepEqual(first.report.scores, second.report.scores);
  assert.equal(
    first.manifest.referenceVersion,
    second.manifest.referenceVersion,
  );
  assert.equal(first.feedback.scores.overall, 1);
  assert.ok(flawed.feedback.scores.overall < first.feedback.scores.overall);
  assert.doesNotMatch(JSON.stringify(first), /FUTURE_ONLY/);
  for (const key of [
    'runId',
    'assistantSkillVersion',
    'criticPromptVersion',
    'preferenceMemoryVersion',
    'referenceVersion',
    'datasetSplitVersion',
    'modelIdentifier',
    'generation',
    'timestamp',
    'configurationHash',
  ])
    assert.ok(first.manifest[key]);
});
void test('Critic validation measures human agreement without an invented acceptance threshold', async () => {
  const model = fixtures.createMockModel(),
    result = await preferences.calibrateCritic(
      model,
      fixture.records,
      config,
      fixture.manifest,
    );
  assert.equal(result.agreement, 1);
  assert.equal(result.threshold, null);
  assert.equal(result.passed, null);
  assert.equal(result.comparisons.length, 3);
  assert.doesNotMatch(
    JSON.stringify(
      model.calls.map(
        ({ input: { demonstrations: _demonstrations, ...currentPair } }) =>
          currentPair,
      ),
    ),
    /annotatorId|reasonTags|humanCorrection/,
  );
});
void test('model output cache keys include model version and generation parameters', async () => {
  const store = new storeModule.MemoryResearchStore(),
    model = new modelModule.MockModelAdapter(
      () => ({ value: 1 }),
      'test-cache-v1',
    ),
    cached = new modelModule.CachedModelAdapter(model, store.cache);
  const request = {
    operation: 'node_match',
    promptVersion: 'v1',
    system: 'test',
    input: { a: 1 },
    generation: config.generation,
  };
  await cached.complete(request);
  await cached.complete(request);
  assert.equal(model.calls.length, 1);
  await cached.complete({
    ...request,
    generation: { ...config.generation, temperature: 0.5 },
  });
  assert.equal(model.calls.length, 2);
});

function sqliteD1(database) {
  return {
    prepare(sql) {
      let args = [];
      const wrapper = {
        bind(...values) {
          args = values;
          return wrapper;
        },
        async first() {
          return database.prepare(sql).get(...args) || null;
        },
        async all() {
          return { results: database.prepare(sql).all(...args) };
        },
        async run() {
          return database.prepare(sql).run(...args);
        },
      };
      return wrapper;
    },
    async batch(statements) {
      database.exec('BEGIN');
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        database.exec('COMMIT');
        return results;
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    },
  };
}
void test('SQLite/D1 integration persists the complete run and enforces immutable references and split isolation', async () => {
  const database = new DatabaseSync(':memory:');
  try {
    database.exec(
      'PRAGMA foreign_keys=ON; CREATE TABLE live_session_preparations (id TEXT PRIMARY KEY);',
    );
    database.exec(
      await readFile(
        new URL('../drizzle/0007_sandbox_research.sql', import.meta.url),
        'utf8',
      ),
    );
    const store = new d1Module.D1ResearchStore(sqliteD1(database));
    await store.registerCases(fixture.cases, fixture.manifest);
    for (const r of fixture.records) {
      await store.putTask(r.task);
      await store.putPreference(r);
    }
    const result = await run(store, 'good', 'd1-run');
    const baselineSkill = await skillModule.defaultAssistantSkill();
    assert.equal(
      (await store.getSkill(baselineSkill.id)).name,
      baselineSkill.name,
    );
    const child = await skillModule.createAssistantSkill(
      {
        name: 'D1 revision',
        parentId: baselineSkill.id,
        author: 'tester',
        rationale: 'Test durable revisions',
        sourceRunIds: [result.manifest.runId],
        instructions: {
          ...baselineSkill.instructions,
          D2T: 'Use concrete issue questions.',
        },
      },
      timestamp,
    );
    await store.putSkill(child);
    await store.putSkill(child);
    assert.equal((await store.listSkills()).length, 2);
    assert.equal((await store.listRuns())[0].runId, result.manifest.runId);
    const calibration = await preferences.calibrateCritic(
      fixtures.createMockModel(),
      fixture.records,
      config,
      fixture.manifest,
      timestamp,
    );
    await store.putCalibration(calibration);
    await store.putCalibration(calibration);
    assert.equal(
      (await store.listCalibrations())[0].memoryVersion,
      memory.version,
    );
    assert.equal((await store.getRun('d1-run')).feedback.scores.overall, 1);
    const audit = {
      id: 'd1-audit',
      runId: result.manifest.runId,
      referenceId: result.manifest.referenceVersion,
      decision: 'MINOR_EDIT',
      reviewer: 'test-reviewer',
      note: 'Synthetic audit persistence check.',
      createdAt: timestamp,
    };
    const referenceBeforeAudit = await store.getReference(audit.referenceId);
    await store.putReferenceAudit(audit);
    assert.deepEqual((await store.listReferenceAudits())[0], audit);
    await assert.rejects(
      store.putReferenceAudit({ ...audit, decision: 'ACCEPT' }),
    );
    await assert.rejects(
      store.putReferenceAudit({
        ...audit,
        id: 'wrong-ref-audit',
        referenceId: 'unrelated-reference',
      }),
      /does not belong/,
    );
    assert.deepEqual(
      await store.getReference(audit.referenceId),
      referenceBeforeAudit,
    );
    assert.throws(
      () =>
        database
          .prepare(
            'UPDATE sandbox_references SET payload_json = ? WHERE id = ?',
          )
          .run('{}', result.manifest.referenceVersion),
      /immutable/,
    );
    assert.throws(
      () =>
        database
          .prepare('DELETE FROM sandbox_references WHERE id = ?')
          .run(result.manifest.referenceVersion),
      /immutable/,
    );
    const entry = fixture.manifest.entries[0];
    assert.throws(
      () =>
        database
          .prepare('INSERT INTO sandbox_cases VALUES (?, ?, ?, ?, ?)')
          .run(
            'leak',
            entry.scenarioId,
            'different-session',
            'final_test',
            '{}',
          ),
      /leakage/,
    );
    assert.ok(
      database
        .prepare('SELECT payload_json FROM sandbox_future_dialogue')
        .get()
        .payload_json.includes('FUTURE_ONLY'),
    );
    assert.doesNotMatch(
      JSON.stringify(
        await store.loadCase(fixture.snapshot.caseId, 'development'),
      ),
      /FUTURE_ONLY/,
    );
    const changedArchive = structuredClone(fixture.cases);
    changedArchive[0].futureTurns[0].text = 'Changed archive';
    await assert.rejects(
      store.registerCases(changedArchive, fixture.manifest),
      /immutable/,
    );
    await assert.rejects(store.putPreference(fixture.records[0]), /UNIQUE/);
  } finally {
    database.close();
  }
});

void test('Critic calibration conditions on training memory, compares a baseline, and never reveals validation labels', async () => {
  const critic = new modelModule.MockModelAdapter((request) => ({
    choice: request.input.demonstrations.length ? 'A' : 'B',
  }));
  const result = await preferences.calibrateCritic(
    critic,
    fixture.records,
    config,
    fixture.manifest,
    timestamp,
  );
  assert.equal(result.agreement, 1);
  assert.equal(result.baselineAgreement, 0);
  assert.equal(result.memoryVersion, memory.version);
  assert.equal(result.passed, null);
  assert.equal(critic.calls.length, 6);
  for (const call of critic.calls) {
    assert.deepEqual(Object.keys(call.input).sort(), [
      'candidates',
      'context',
      'demonstrations',
      'stage',
    ]);
    for (const example of call.input.demonstrations) {
      assert.equal(example.provenance.split, 'preference_train');
      assert.notEqual(
        example.provenance.scenarioId,
        call.input.context.snapshot.scenarioId,
      );
      assert.notEqual(
        example.provenance.sessionId,
        call.input.context.snapshot.sessionId,
      );
      assert.equal(example.stage, call.input.stage);
    }
  }
  assert.ok(
    Object.values(result.byStage).every(
      (s) => s.count === 1 && s.agreement === 1,
    ),
  );
});

void test('human explanations survive memory export and ReferenceBuilder validation', async () => {
  const records = structuredClone(fixture.records);
  records[0].note = 'Prefer specific questions to broad category labels.';
  const updated = await preferences.buildPreferenceMemory(
    records,
    fixture.manifest,
    config,
    timestamp,
  );
  assert.ok(updated.collections.D2T.some((e) => e.reason === records[0].note));
  const model = fixtures.createMockModel();
  await new referenceModule.ReferenceBuilder(model, config).build(
    {
      snapshot: fixture.snapshot,
      demonstrations: preferences.buildCriticContext(
        updated,
        { snapshot: fixture.snapshot },
        config,
      ),
      preferenceMemoryVersion: updated.version,
    },
    timestamp,
  );
  assert.ok(
    model.calls[0].input.demonstrations.some(
      (e) => e.reason === records[0].note,
    ),
  );
});

void test('changing a Skill changes actual Agent instructions, cache identity, and output version', async () => {
  const store = await seededStore();
  const original = await skillModule.defaultAssistantSkill();
  await store.putSkill(original);
  const revision = await skillModule.createAssistantSkill(
    {
      name: 'Issue questions',
      parentId: original.id,
      author: 'human',
      rationale: 'Make titles actionable.',
      sourceRunIds: [],
      instructions: {
        ...original.instructions,
        D2T: 'UNIQUE_POLICY_MARKER: express every issue as a negotiable question.',
      },
    },
    timestamp,
  );
  await store.putSkill(revision);
  const model = fixtures.createMockModel();
  const cached = new modelModule.CachedModelAdapter(model, store.cache);
  await taskModule.generateAssistantGraph(
    fixture.snapshot,
    cached,
    config,
    original,
  );
  const output = await taskModule.generateAssistantGraph(
    fixture.snapshot,
    cached,
    config,
    revision,
  );
  await taskModule.generateAssistantGraph(
    fixture.snapshot,
    cached,
    config,
    revision,
  );
  assert.equal(model.calls.length, 2);
  assert.match(model.calls[1].system, /UNIQUE_POLICY_MARKER/);
  assert.doesNotMatch(model.calls[0].system, /UNIQUE_POLICY_MARKER/);
  assert.equal(output.skillVersion, revision.id);
  assert.deepEqual(Object.keys(model.calls[1].input), ['snapshot']);
  await assert.rejects(
    store.putSkill({ ...revision, instructions: original.instructions }),
    /integrity/,
  );
  await assert.rejects(
    taskModule.generateAssistantGraph(fixture.snapshot, model, config, {
      ...revision,
      name: 'tampered',
    }),
    /integrity/,
  );
});

void test('Skill comparison pins reference and memory even after new human preferences are recorded', async () => {
  const store = await seededStore();
  const baseline = await run(store, 'good', 'baseline-policy');
  const original = await store.getSkill(
    baseline.manifest.assistantSkillVersion,
  );
  const revision = await skillModule.createAssistantSkill(
    {
      name: 'Revision',
      parentId: original.id,
      author: 'human',
      rationale: 'Review issues.',
      sourceRunIds: [baseline.manifest.runId],
      instructions: {
        ...original.instructions,
        D2T: 'Ask concrete negotiation questions.',
      },
    },
    timestamp,
  );
  const extra = structuredClone(fixture.records[0]);
  extra.id = 'extra-record';
  extra.task.id = 'extra-task';
  extra.note = 'A new preference after baseline.';
  await store.putTask(extra.task);
  await store.putPreference(extra);
  const critic = fixtures.createMockModel();
  const compared = await pipeline.runSandbox({
    store,
    caseId: fixture.snapshot.caseId,
    runId: 'compared-policy',
    timestamp,
    mode: 'development',
    config,
    critic,
    assistant: fixtures.createMockModel(),
    topicMatcher: matcher,
    argumentMatcher: matcher,
    evidenceJudge: judge,
    skill: revision,
    baselineRunId: baseline.manifest.runId,
  });
  assert.equal(
    compared.manifest.referenceVersion,
    baseline.manifest.referenceVersion,
  );
  assert.equal(
    compared.manifest.preferenceMemoryVersion,
    baseline.manifest.preferenceMemoryVersion,
  );
  assert.equal(compared.manifest.baselineRunId, baseline.manifest.runId);
  assert.equal(compared.manifest.assistantSkillVersion, revision.id);
  assert.equal(critic.calls.length, 0);
  await assert.rejects(
    pipeline.runSandbox({
      store,
      caseId: fixture.snapshot.caseId,
      runId: 'invalid-comparison',
      timestamp,
      mode: 'development',
      config: { ...config, evidenceConfidenceThreshold: 0.99 },
      critic,
      assistant: fixtures.createMockModel(),
      topicMatcher: matcher,
      argumentMatcher: matcher,
      evidenceJudge: judge,
      baselineRunId: baseline.manifest.runId,
    }),
    /same case, configuration/,
  );
  await assert.rejects(
    pipeline.runSandbox({
      store,
      caseId: fixture.snapshot.caseId,
      runId: 'invalid-final-comparison',
      timestamp,
      mode: 'final-evaluation',
      config,
      critic,
      assistant: fixtures.createMockModel(),
      topicMatcher: matcher,
      argumentMatcher: matcher,
      evidenceJudge: judge,
      baselineRunId: baseline.manifest.runId,
    }),
    /development/,
  );
});

void test('Skill revisions cannot cite final evaluation runs or a missing parent', async () => {
  const store = await seededStore();
  const original = await skillModule.defaultAssistantSkill();
  await store.putSkill(original);
  const revision = await skillModule.createAssistantSkill(
    {
      name: 'Invalid source',
      parentId: original.id,
      author: 'human',
      rationale: 'Must fail.',
      sourceRunIds: ['final-only'],
      instructions: original.instructions,
    },
    timestamp,
  );
  store.getRun = async () => ({ manifest: { mode: 'final-evaluation' } });
  await assert.rejects(store.putSkill(revision), /development/);
  const orphan = await skillModule.createAssistantSkill(
    {
      name: 'Orphan',
      parentId: 'missing',
      author: 'human',
      rationale: 'Must fail.',
      sourceRunIds: [],
      instructions: original.instructions,
    },
    timestamp,
  );
  await assert.rejects(store.putSkill(orphan), /Parent/);
});

void test('source navigation distinguishes exact provenance from context-only coverage', () => {
  const graph = structuredClone(fixture.goodAssistant.graph);
  const quote = graph.evidence[0];
  assert.equal(
    navigation.locateEvidence(graph, fixture.snapshot.chunks, quote).verified,
    true,
  );
  assert.equal(navigation.locateEvidence(graph, [], quote).verified, false);
  assert.equal(
    navigation.locateEvidence(graph, fixture.snapshot.chunks, {
      ...quote,
      quote: 'invented',
    }).verified,
    false,
  );
  assert.equal(
    navigation.locateEvidence(graph, fixture.snapshot.chunks, {
      ...quote,
      start: -1,
    }).verified,
    false,
  );
  graph.evidence.forEach((e) => {
    e.relation = 'context';
  });
  const summary = navigation.topicPreparationSummary(
    graph,
    'delivery',
    fixture.snapshot.chunks,
  );
  assert.equal(summary.missingEvidence, summary.arguments);
});

void test('source excerpts select a relevant passage without changing the source text', () => {
  const relevant =
    'The guards require compensation before aid distribution can begin.';
  const quote = `${'Unrelated weather information. '.repeat(30)}\n\n${relevant}\n\nOther material follows.`;
  const excerpt = navigation.evidenceExcerpt(
    quote,
    'Guard compensation and aid distribution',
  );
  assert.equal(excerpt.text, relevant);
  assert.ok(quote.includes(excerpt.text));
  assert.equal(excerpt.leadingEllipsis, true);
  assert.equal(excerpt.trailingEllipsis, true);
  const short = navigation.evidenceExcerpt(relevant, 'compensation');
  assert.equal(short.text, relevant);
  assert.equal(short.leadingEllipsis, false);
  assert.equal(short.trailingEllipsis, false);
});

void test('oversized source paragraphs remain bounded, verbatim and display-only', () => {
  const quote = 'guard compensation '.repeat(100);
  const excerpt = navigation.evidenceExcerpt(quote, 'guard compensation');
  assert.ok(excerpt.text.length <= 600);
  assert.ok(quote.includes(excerpt.text));
  assert.equal(excerpt.trailingEllipsis, true);
  assert.equal(navigation.evidenceExcerpt('', '').text, '');
});

void test('role, goals and constraints round-trip as optional frozen task context', () => {
  const taskContext = {
    role: 'Buyer',
    goals: ['Confirm supply'],
    constraints: ['Stay within budget'],
  };
  const snapshot = domain.parseSnapshot({ ...fixture.snapshot, taskContext });
  assert.deepEqual(snapshot.taskContext, taskContext);
  assert.throws(
    () =>
      domain.parseSnapshot({
        ...snapshot,
        taskContext: { ...taskContext, hiddenAnswer: 'forbidden' },
      }),
    /unexpected/,
  );
  const created = domain.createCaseSnapshot({
    ...snapshot,
    dialogue: snapshot.dialoguePrefix,
  });
  assert.deepEqual(created.snapshot.taskContext, taskContext);
});

void test('human reference audits are append-only observations and do not change scores or references', async () => {
  const store = await seededStore();
  const evaluated = await run(store, 'good', 'audit-development-run');
  const audit = {
    id: 'memory-audit',
    runId: evaluated.manifest.runId,
    referenceId: evaluated.manifest.referenceVersion,
    decision: 'REJECT',
    reviewer: 'test-reviewer',
    note: 'Synthetic audit only.',
    createdAt: timestamp,
  };
  const reference = await store.getReference(audit.referenceId);
  await store.putReferenceAudit(audit);
  await assert.rejects(
    store.putReferenceAudit({ ...audit, decision: 'ACCEPT' }),
    /append-only/,
  );
  await assert.rejects(
    store.putReferenceAudit({
      ...audit,
      id: 'missing-run-audit',
      runId: 'unknown',
    }),
    /does not belong/,
  );
  await assert.rejects(
    store.putReferenceAudit({
      ...audit,
      id: 'wrong-ref-audit',
      referenceId: 'other-reference',
    }),
    /does not belong/,
  );
  assert.deepEqual(await store.getReference(audit.referenceId), reference);
  assert.deepEqual(await store.getRun(audit.runId), evaluated);
  const records = await store.listReferenceAudits();
  records[0].note = 'Should not mutate stored data';
  assert.equal((await store.listReferenceAudits())[0].note, audit.note);
});
