import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import {
  dialecticalFixture,
  fixtureEmbed,
  fixtureGenerate,
} from '../dialectical-pipeline/fixtures/dialectical-assistance.mjs';
import { buildDialecticalGraph } from '../dialectical-pipeline/graph/dialectical-graph.mjs';
import { prepareDialecticalBundles } from '../dialectical-pipeline/pipeline.mjs';
import { createPlanCSelector } from '../dialectical-pipeline/selection/plan-c-runtime.mjs';
import {
  createSubgraphControlView,
  inspectLinearPolicy,
  selectSubgraphs,
  SUBGRAPH_POLICY_VERSION,
  SUBGRAPH_POLICY_WEIGHT_COUNT,
  trainSubgraphPolicy,
} from '../lib/subgraph-selector.mjs';
import {
  auditLocalDecisions,
  boundedOracleSearch,
  runTrainLofoBenchmark,
} from '../dialectical-pipeline/selection/lofo-and-search-audit.mjs';
import {
  buildSelectionSkillView,
  createSubgraphSelectionSkill,
  evolveSubgraphSelectionSkills,
  selectSubgraphsWithSelectionSkill,
} from '../dialectical-pipeline/selection/skill-evolution.ts';
import {
  budgetCalibrationFloor,
  downstreamUtilityScore,
  prepareDownstreamUtility,
  prepareDownstreamUtilityMetrics,
} from '../dialectical-pipeline/selection/downstream-utility.mjs';

function fixture(overrides = {}) {
  const documents = new Map([
    ['private-material', '📎 Source canary detail'],
    ['condition-document', 'Approval required'],
    ['future-material', 'Future outcome'],
  ]);
  const scope = (documentId, start, end) => ({
    documentId,
    start,
    end,
    quote: Array.from(documents.get(documentId)).slice(start, end).join(''),
  });
  const statement = scope('private-material', 2, 15);
  const condition = scope('condition-document', 0, 8);
  const future = scope('future-material', 0, 6);
  const bundle = (id, topicId, args) => ({
    id,
    topicIds: [topicId],
    sourceIds: ['source-one'],
    anchors: [statement],
    requiredAnchors: [],
    hotspot: 0.9,
    action: 0.8,
    card: { text: `${id}: card.` },
    ...args,
  });
  const input = {
    snapshotId: 'pre-turn-one',
    familyId: 'fixture-family',
    asOfTurn: 1,
    budgets: {
      maxCards: 3,
      maxSources: 2,
      maxBriefBytes: 100,
      maxExpansions: 2,
    },
    seedIds: ['primary'],
    bundles: [
      bundle('primary', 'first topic', {
        neighbors: [
          { id: 'secondary', direction: 'forward' },
          'duplicate',
          'future',
          'missing-condition',
          'noise',
        ],
      }),
      bundle('secondary', 'second topic', {
        anchors: [statement, condition],
        requiredAnchors: [condition],
        sourceIds: ['source-one', 'source-two'],
        hotspot: 0.7,
        action: 0.8,
      }),
      bundle('duplicate', 'first topic', {
        hotspot: 0.7,
        action: 0.7,
        uncertainty: 0.25,
      }),
      bundle('future', 'excluded topic', {
        anchors: [future],
        hotspot: 1,
        action: 1,
      }),
      bundle('missing-condition', 'unavailable closure topic', {
        requiredAnchors: [condition],
        hotspot: 1,
        action: 1,
      }),
      bundle('noise', 'different but irrelevant topic', {
        hotspot: 0,
        action: 0,
        uncertainty: 0.8,
      }),
    ],
    ...overrides,
  };
  const verify = (anchor, scope) => {
    const text = documents.get(anchor.documentId);
    return (
      text != null &&
      anchor.documentId !== 'future-material' &&
      scope.asOfTurn === 1 &&
      Array.from(text).slice(anchor.start, anchor.end).join('') === anchor.quote
    );
  };
  return createSubgraphControlView(input, verify);
}

test('structural view keeps source text private and verifies condition closure before optimization', () => {
  const { view, bundleIdByAlias } = fixture();
  const serialized = JSON.stringify(view);
  for (const raw of [
    'Source canary',
    'private-material',
    'first topic',
    'future-material',
    'card.',
  ]) {
    assert.ok(!serialized.includes(raw));
  }
  const row = (original) =>
    view.bundles.find(({ id }) => bundleIdByAlias[id] === original);
  assert.deepEqual(row('future').blockedReasons, ['invalid_anchor']);
  assert.deepEqual(row('missing-condition').blockedReasons, [
    'missing_condition_closure',
  ]);
  assert.equal(row('secondary').forwardDistance, 1);
  assert.equal(row('secondary').backwardDistance, null);
});

test('penalized coverage uses shared budget and stops rather than filling it with duplicates', () => {
  const { view, bundleIdByAlias } = fixture();
  const result = selectSubgraphs(view, { plan: 'B' });
  assert.deepEqual(
    result.bundleIds.map((id) => bundleIdByAlias[id]),
    ['primary', 'secondary'],
  );
  assert.deepEqual(
    result.trace.map((row) => row.action),
    ['EXPAND', 'SELECT', 'SELECT', 'STOP'],
  );
  assert.equal(result.stopReason, 'nonpositive_marginal_utility');
  assert.equal(result.utility.costs.sources, 2);
  assert.equal(
    result.utility.costs.textBytes,
    Buffer.byteLength(JSON.stringify(['primary: card.', 'secondary: card.'])),
  );
  assert.equal(result.utility.overhead.documentHops, 1);
  const limited = selectSubgraphs(
    fixture({ budgets: { maxCards: 5, maxSources: 1, maxBriefBytes: 100 } })
      .view,
  );
  assert.deepEqual(limited.bundleIds, ['B000000']);
});

test('numeric learning is reproducible, checks family membership, and cannot uncover blocked actions', async () => {
  const { view } = fixture();
  const options = {
    iterations: 25,
    samples: 8,
    seed: 2026,
    familySplits: { 'fixture-family': 'train' },
    evaluate: (terminal) => {
      assert.equal(terminal.snapshotId, view.snapshotId);
      assert.ok(
        terminal.bundleIds.every((id) => !['B000003', 'B000004'].includes(id)),
      );
      return Number(terminal.bundleIds.includes('B000001'));
    },
  };
  const artifact = await trainSubgraphPolicy([view], options);
  assert.equal(artifact.rewardSource, 'train-split-downstream-utility');
  assert.deepEqual(artifact.trainingFamilyIds, [view.familyId]);
  assert.deepEqual(await trainSubgraphPolicy([view], options), artifact);
  assert.equal(artifact.weights.length, SUBGRAPH_POLICY_WEIGHT_COUNT);
  assert.notDeepEqual(
    artifact.weights,
    [0, 0.9, 0.6, 0.2, -0.4, -0.25, -0.35, 0, 0.7, 0.1, 0, 0.1, 0, 0.1, 0.2],
  );
  assert.deepEqual(
    selectSubgraphs(view, {
      plan: 'A',
      weights: artifact.weights,
    }).bundleIds.includes('B000003'),
    false,
  );
  await assert.rejects(
    trainSubgraphPolicy([view], {
      ...options,
      familySplits: { 'fixture-family': 'test' },
    }),
    /only families assigned to train/,
  );
  await assert.rejects(
    trainSubgraphPolicy([view], { ...options, evaluate: undefined }),
    /independent train-split downstream rewards/,
  );
});

test('downstream rewards can train the STOP boundary even when structural gains are positive', async () => {
  const { view } = fixture();
  assert.ok(selectSubgraphs(view, { plan: 'B' }).bundleIds.length > 0);
  const policy = await trainSubgraphPolicy([view], {
    familySplits: { [view.familyId]: 'train' },
    iterations: 30,
    samples: 8,
    learningRate: 0.4,
    seed: 37,
    evaluate: ({ familyId, bundleIds }) => {
      assert.equal(familyId, view.familyId);
      return Number(bundleIds.length === 0);
    },
  });
  assert.ok(policy.weights[12] > 0);
  assert.deepEqual(
    selectSubgraphs(view, { plan: 'A', weights: policy.weights }).bundleIds,
    [],
  );
});

test('train-only empty STOP calibration improves greedy decoding and keeps empty legal', async () => {
  const { view } = fixture({
    budgets: {
      maxCards: 1,
      maxSources: 2,
      maxBriefBytes: 100,
      maxExpansions: 0,
    },
  });
  const options = {
    familySplits: { [view.familyId]: 'train' },
    coefficients: { alpha: 0, beta: 0, gamma: 100 },
    iterations: 1,
    samples: 2,
    evaluate: ({ bundleIds }) => Number(bundleIds.length === 1),
  };
  const raw = await trainSubgraphPolicy([view], options);
  const policy = await trainSubgraphPolicy([view], {
    ...options,
    calibrateEmptyStop: true,
  });
  assert.deepEqual(raw.weights, policy.weights);
  assert.deepEqual(raw.meanTrainReward, policy.meanTrainReward);
  assert.equal(policy.deployment.rawMeanGreedyReward, 0);
  assert.equal(policy.deployment.meanGreedyReward, 1);
  const decoding = {
    weights: policy.weights,
    coefficients: options.coefficients,
  };
  const greedy = inspectLinearPolicy(view, {
    ...decoding,
    emptyStopBias: policy.deployment.emptyStopBias,
  });
  assert.equal(greedy.bundleIds.length, 1);
  const replay = inspectLinearPolicy(view, {
    ...decoding,
    actions: greedy.trace,
  });
  assert.equal(
    greedy.decisions.at(-1).actions[0].logit,
    replay.decisions.at(-1).actions[0].logit,
  );
  assert.throws(
    () =>
      inspectLinearPolicy(view, {
        ...decoding,
        actions: [
          { action: 'SELECT', bundleId: 'B000003' },
          { action: 'STOP' },
        ],
      }),
    /illegal/,
  );

  const emptyPreferred = await trainSubgraphPolicy([view], {
    ...options,
    calibrateEmptyStop: true,
    evaluate: ({ bundleIds }) => -bundleIds.length,
  });
  assert.equal(emptyPreferred.deployment.emptyStopBias, 0);
  assert.deepEqual(
    selectSubgraphs(view, {
      ...decoding,
      plan: 'A',
      weights: emptyPreferred.weights,
      emptyStopBias: emptyPreferred.deployment.emptyStopBias,
    }).bundleIds,
    [],
  );
});

test('Plan B charges admissible Steiner bridges and never combines disconnected prize roots', () => {
  const { view } = fixture();
  const editable = structuredClone(view);
  const [root, target, bridge, blocked, , island] = editable.bundles;
  editable.seedIds.push(island.id);
  island.hotspot = 0.6;
  island.action = 0.5;
  root.neighbors = [
    { id: bridge.id, direction: 'forward' },
    { id: blocked.id, direction: 'forward' },
  ];
  bridge.neighbors = [{ id: target.id, direction: 'forward' }];
  blocked.neighbors = [{ id: target.id, direction: 'forward' }];
  const connected = selectSubgraphs(editable, { plan: 'B' });
  assert.deepEqual(connected.bundleIds, [root.id, target.id]);
  assert.deepEqual(connected.utility.connectivity, {
    rootId: root.id,
    edges: [
      [root.id, bridge.id],
      [bridge.id, target.id],
    ],
    bridgeBundleIds: [bridge.id],
    cost: 0.06,
  });
  assert.deepEqual(connected.trace[3].bridgePath, [
    root.id,
    bridge.id,
    target.id,
  ]);
  for (const connectivity of [{ maxBridgeNodes: 0 }, { bridgeCost: 10 }]) {
    assert.deepEqual(
      selectSubgraphs(editable, { plan: 'B', connectivity }).bundleIds,
      [root.id],
    );
  }
});

test('reflected priorities affect selection order without legalizing a blocked candidate', () => {
  const { view } = fixture();
  assert.throws(
    () => selectSubgraphs(view, { plan: 'C', skillPriorities: { B000003: 1 } }),
    /admitted alias/,
  );
  assert.deepEqual(
    selectSubgraphs(view, { plan: 'C', skillPriorities: { B000001: 1 } })
      .bundleIds,
    ['B000001', 'B000000'],
  );
});

const selectionGeneration = {
  maxTokens: 800,
  maxInputCharacters: 5000,
  temperature: 0,
};
const topicSummaries = {
  T000000: 'Role A asks about verifiable admission thresholds.',
  T000001: 'Role B requests defining the next review step.',
  T000004: 'Other topics.',
};

function modelWith(respond) {
  return {
    identifier: 'selection-test',
    cacheIdentity: 'selection-test',
    complete: async (request) => respond(request),
  };
}

test('selection-only skill receives the vetted view and enforces explicit STOP and hard budgets', async () => {
  const { view, topicIdByAlias } = fixture();
  assert.equal(topicIdByAlias.T000000, 'first topic');
  const skill = await createSubgraphSelectionSkill(
    'Inspect coverage, then stop.',
  );
  const expected = buildSelectionSkillView(view, topicSummaries);
  assert.deepEqual(
    expected.topics.map(({ id }) => id),
    ['T000000', 'T000001', 'T000004'],
  );
  const options = { skill, topicSummaries, generation: selectionGeneration };
  const result = await selectSubgraphsWithSelectionSkill(view, {
    ...options,
    model: modelWith((request) => {
      assert.deepEqual(request.input, expected);
      const serialized = JSON.stringify(request.input);
      assert.ok(
        !serialized.includes('pre-turn-one') &&
          !serialized.includes('condition-document'),
      );
      return {
        actions: [
          { action: 'SELECT', bundleId: 'B000001' },
          { action: 'STOP' },
        ],
      };
    }),
  });
  assert.deepEqual(result.bundleIds, ['B000001']);
  assert.equal(result.stopReason, 'selection_skill_stop');
  for (const [actions, error] of [
    [
      [{ action: 'SELECT', bundleId: 'B000003' }, { action: 'STOP' }],
      /unavailable/,
    ],
    [[{ action: 'SELECT', bundleId: 'B000001' }], /explicit STOP/],
    [[{ action: 'STOP' }, { action: 'STOP' }], /invalid action/],
  ]) {
    await assert.rejects(
      selectSubgraphsWithSelectionSkill(view, {
        ...options,
        model: modelWith(() => ({ actions })),
      }),
      error,
    );
  }
  const tight = fixture({
    budgets: { maxCards: 3, maxSources: 1, maxBriefBytes: 100 },
  }).view;
  await assert.rejects(
    selectSubgraphsWithSelectionSkill(tight, {
      ...options,
      model: modelWith(() => ({
        actions: [
          { action: 'SELECT', bundleId: 'B000001' },
          { action: 'STOP' },
        ],
      })),
    }),
    /hard budget/,
  );
});

test('selection skill evolution reflects on the deployed view and validates explicit STOP on independent development families', async () => {
  const train = fixture().view;
  const dev = fixture({
    snapshotId: 'pre-turn-two',
    familyId: 'validation-family',
  }).view;
  const trainSummary = { ...topicSummaries, T000000: 'Training summary.' };
  const devSummary = { ...topicSummaries, T000000: 'Validation summary.' };
  const options = {
    reflectionCases: [{ view: train, topicSummaries: trainSummary }],
    validationCases: [{ view: dev, topicSummaries: devSummary }],
    familySplits: { [train.familyId]: 'train', [dev.familyId]: 'dev' },
    generation: selectionGeneration,
    iterations: 1,
    model: modelWith(({ system }) => ({
      actions: [
        ...(system.includes('Pick the available actionable check.')
          ? [{ action: 'SELECT', bundleId: 'B000001' }]
          : []),
        { action: 'STOP' },
      ],
    })),
    reflector: modelWith(({ input }) => {
      assert.deepEqual(
        input.traces[0].input,
        buildSelectionSkillView(train, trainSummary),
      );
      assert.deepEqual(input.traces[0].actions, [{ action: 'STOP' }]);
      assert.ok(!JSON.stringify(input).includes('Validation summary'));
      return { instruction: 'Pick the available actionable check.' };
    }),
    evaluate: ({ bundleIds, trace }) => {
      assert.equal(trace.at(-1).action, 'STOP');
      return {
        hotspotCoverage: bundleIds.length,
        effectiveResponse: bundleIds.length,
        cognitiveOverhead: 0,
      };
    },
  };
  const result = await evolveSubgraphSelectionSkills(options);
  assert.equal(result.archive.length, 1);
  assert.equal(
    result.archive[0].skill.instruction,
    'Pick the available actionable check.',
  );
  await assert.rejects(
    evolveSubgraphSelectionSkills({
      ...options,
      familySplits: { [train.familyId]: 'train', [dev.familyId]: 'test' },
    }),
    /distinct train and dev snapshots/,
  );
});

test('Plan C classifies invalid model responses and only falls back on explicit opt-in', async () => {
  const { view, topicIdByAlias } = fixture({
    budgets: { maxCards: 3, maxSources: 1, maxBriefBytes: 100 },
  });
  const scope = {
    topicIdByAlias,
    selectionTopics: {
      deidentificationReviewed: true,
      byTopic: Object.fromEntries(
        Object.values(topicIdByAlias).map((id) => [id, 'Reviewed topic summary.']),
      ),
    },
  };
  const skill = await createSubgraphSelectionSkill(
    'Inspect coverage, then stop.',
  );
  const invalid = [
    ['private raw model output', 'selection_model_invalid_json'],
    [JSON.stringify({ actions: [] }), 'missing_or_invalid_stop'],
    [
      JSON.stringify({
        actions: [
          { action: 'SELECT', bundleId: 'B000003' },
          { action: 'STOP' },
        ],
      }),
      'unavailable_or_repeated_action',
    ],
    [
      JSON.stringify({
        actions: [
          { action: 'SELECT', bundleId: 'B000001' },
          { action: 'STOP' },
        ],
      }),
      'hard_budget_exceeded',
    ],
  ];
  for (const [response, reason] of invalid) {
    const requests = [];
    const selector = await createPlanCSelector({
      policies: {
        maxTokens: 500,
        generation: { maxTokens: 64, maxInputCharacters: 5000 },
      },
      skill,
      model: 'mock-selection',
      generate: async (request) => {
        requests.push(request);
        return { text: response };
      },
    });
    const result = await selector.select(view, scope);
    assert.equal(requests[0].maxTokens, 64);
    assert.equal(requests[0].temperature, 0);
    assert.equal(requests[0].maxInputCharacters, 5000);
    assert.equal(result.selectionStatus, 'invalid_skill_output');
    assert.equal(result.selectionFailureReason, reason);
    assert.equal(result.effectivePlan, null);
    assert.deepEqual(result.bundleIds, []);
    assert.ok(!JSON.stringify(result).includes('private raw model output'));
  }
  const fallback = await createPlanCSelector({
    policies: { fallbackToPlanB: true },
    skill,
    model: 'mock-selection',
    generate: async () => ({ text: 'invalid' }),
  });
  const result = await fallback.select(view, scope);
  assert.equal(result.selectionStatus, 'fallback_plan_b');
  assert.equal(result.effectivePlan, 'B');
  assert.equal(result.fallbackReason, 'selection_model_invalid_json');
  assert.deepEqual(
    result.bundleIds,
    selectSubgraphs(view, { plan: 'B' }).bundleIds,
  );
});

test('Plan C CLI evolves an isolated skill and batch evaluation survives invalid output', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'plan-c-regression-'));
  const paths = Object.fromEntries(
    ['manifest', 'train', 'dev', 'skill', 'evaluation', 'adapter'].map(
      (name) => [
        name,
        join(dir, `${name}.${name === 'adapter' ? 'mjs' : 'json'}`),
      ],
    ),
  );
  const writeJson = (path, data) => writeFile(path, JSON.stringify(data));
  const manifest = dialecticalFixture();
  manifest.config.selector = {
    plan: 'C',
    model: 'selector-fixture',
    generation: { maxTokens: 81, temperature: 0.2 },
  };
  manifest.config.skillEvolution = {
    iterations: 1,
    reflectorModel: 'reflector-fixture',
  };
  const splits = ['train', 'dev', 'test'];
  const summaries = ['TRAIN_VETTED', 'DEV_VETTED', 'TEST_VETTED'];
  for (const [i, row] of manifest.cases.entries()) {
    const split = splits[i];
    const { snapshot, query } = row;
    manifest.familySplits[snapshot.familyId] = split;
    const graph = await buildDialecticalGraph({
      snapshot,
      generate: fixtureGenerate,
      embed: fixtureEmbed,
      model: manifest.config.model,
      options: manifest.config.graph,
    });
    const { bundles, topicIdByAlias } = await prepareDialecticalBundles(graph, {
      query,
      budgets: manifest.config.budgets,
      embed: fixtureEmbed,
    });
    row.selectionTopics = {
      deidentificationReviewed: true,
      byTopic: Object.fromEntries(
        Object.values(topicIdByAlias).map((id) => [id, summaries[i]]),
      ),
    };
    if (split === 'test') continue;
    const points = bundles.flatMap(({ card }) => card.displayedPoints);
    assert.ok(points.length);
    await writeJson(paths[split], {
      schemaVersion: `${split}-downstream-utility-1`,
      calibration: {
        displayTextBytes: 2400,
        verificationUnits: 4,
        documentHops: 4,
      },
      bySnapshot: {
        [snapshot.snapshotId]: {
          ...graph.snapshot,
          hotspots: [{ id: 'delivery', weight: 1 }],
          assessments: points.map(({ id }) => ({
            id,
            grounded: true,
            actionable: true,
          })),
          hotspotMatches: points.map(({ id }) => ({
            atomId: id,
            hotspotId: 'delivery',
            score: 1,
          })),
        },
      },
    });
  }
  await writeJson(paths.manifest, manifest);
  await writeFile(
    paths.adapter,
    `
    import assert from 'node:assert/strict';
    import { fixtureEmbed, fixtureGenerate } from ${JSON.stringify(new URL('../dialectical-pipeline/fixtures/dialectical-assistance.mjs', import.meta.url).href)};
    export const embed = fixtureEmbed;
    export async function generate(request) {
      const { user, system, model, maxTokens, temperature } = request;
      const input = JSON.parse(user);
      if (Array.isArray(input.traces)) {
        assert.equal(model, 'reflector-fixture');
        assert.match(user, /TRAIN_VETTED/);
        assert.doesNotMatch(user, /DEV_VETTED|TEST_VETTED|buyer-memo/);
        return { text: JSON.stringify({ instruction: 'Take the grounded bundle, then stop.' }) };
      }
      if (Array.isArray(input.topics)) {
        assert.equal(model, 'selector-fixture');
        assert.equal(maxTokens, 81);
        assert.equal(temperature, 0.2);
        assert.doesNotMatch(user, /TEST_VETTED|buyer-memo|fixture-snapshot/);
        if (user.includes('EVAL_BAD')) return { text: 'unparseable output' };
        if (user.includes('EVAL_GOOD')) return { text: JSON.stringify({ actions: [{ action: 'STOP' }] }) };
        const actions = system.includes('Take the grounded bundle') ? [{ action: 'SELECT', bundleId: input.bundles[0].id }] : [];
        return { text: JSON.stringify({ actions: [...actions, { action: 'STOP' }] }) };
      }
      return fixtureGenerate(request);
    }
  `,
  );
  const runNode = promisify(execFile);
  const evolution = await runNode(process.execPath, [
    '--import',
    'tsx',
    'dialectical-pipeline/selection/evolve-selection-skill.mjs',
    '--input',
    paths.manifest,
    '--adapter',
    paths.adapter,
    '--train-references',
    paths.train,
    '--dev-references',
    paths.dev,
    '--output',
    paths.skill,
  ]);
  const skill = JSON.parse(await readFile(paths.skill, 'utf8'));
  assert.equal(skill.schemaVersion, 'subgraph-selection-skill-1');
  assert.equal(skill.id, JSON.parse(evolution.stdout).selectedSkillId);
  assert.equal(skill.instruction, 'Take the grounded bundle, then stop.');

  const evaluation = structuredClone(manifest);
  evaluation.config.selector.skill = paths.skill;
  for (const [i, row] of evaluation.cases.entries()) {
    evaluation.familySplits[row.snapshot.familyId] = 'test';
    row.selectionTopics.byTopic = Object.fromEntries(
      Object.keys(row.selectionTopics.byTopic).map((id) => [
        id,
        i === 0 ? 'EVAL_BAD' : 'EVAL_GOOD',
      ]),
    );
  }
  await writeJson(paths.evaluation, evaluation);
  const participants = join(dir, 'participants');
  const finished = await runNode(process.execPath, [
    '--import',
    'tsx',
    'dialectical-pipeline/run.mjs',
    '--input',
    paths.evaluation,
    '--adapter',
    paths.adapter,
    '--output-dir',
    join(dir, 'research'),
    '--study-public',
    participants,
    '--study-key',
    join(dir, 'key.json'),
  ]);
  const { evaluations } = JSON.parse(finished.stdout);
  assert.deepEqual(
    evaluations.map(({ selectionStatus, effectivePlan }) => [
      selectionStatus,
      effectivePlan,
    ]),
    [
      ['invalid_skill_output', null],
      ['completed', 'C'],
      ['completed', 'C'],
    ],
  );
  assert.equal(
    evaluations[0].selectionFailureReason,
    'selection_model_invalid_json',
  );
  const failedRun = JSON.parse(
    await readFile(join(dir, 'research', 'comparison-snapshot-1.json'), 'utf8'),
  );
  assert.equal(failedRun.selectionStatus, 'invalid_skill_output');
  assert.equal(failedRun.arms.chatbot_hybrid_rag.status, 'completed');
  const publicPack = JSON.parse(
    await readFile(join(participants, 'negotiation-study.json'), 'utf8'),
  );
  assert.equal(publicPack.scenarios.length, 3);
});

test('slot 10 STOP progress avoids canceling and resists empty collapse with negative distractors', async () => {
  const ep1 = fixture({
    snapshotId: 'slot10-snap-1',
    seedIds: ['primary', 'noise'],
  }).view;
  const ep2 = fixture({
    snapshotId: 'slot10-snap-2',
    seedIds: ['primary', 'noise'],
  }).view;
  const primaryAlias = ep1.bundles.find(
    (row) => !row.blockedReasons.length && row.hotspot === 0.9,
  ).id;
  const secondaryAlias = ep1.bundles.find(
    (row) => !row.blockedReasons.length && row.hotspot === 0.7 && row.uncertainty === 0,
  ).id;
  const noiseAlias = ep1.bundles.find(
    (row) => !row.blockedReasons.length && row.hotspot === 0,
  ).id;

  const stopHasPickedUnit = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0];
  const stopProgressUnit = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1];
  const emptyStep = inspectLinearPolicy(ep1, {
    weights: stopProgressUnit,
    actions: [{ action: 'STOP' }],
  }).decisions[0].actions;
  const stopAtEmpty = emptyStep.find((row) => row.action === 'STOP');
  assert.equal(stopAtEmpty.logit, 0);
  for (const row of emptyStep.filter((item) => item.action !== 'STOP')) {
    assert.equal(row.logit, 0);
  }

  const afterOneStep = inspectLinearPolicy(ep1, {
    weights: stopProgressUnit,
    actions: [{ action: 'SELECT', bundleId: primaryAlias }, { action: 'STOP' }],
  }).decisions[1].actions;
  const stopAfterOne = afterOneStep.find((row) => row.action === 'STOP');
  assert.equal(stopAfterOne.logit, 1 / ep1.budgets.maxCards);
  for (const row of afterOneStep.filter((item) => item.action !== 'STOP')) {
    assert.equal(row.logit, 0);
  }

  const afterOneHasPicked = inspectLinearPolicy(ep1, {
    weights: stopHasPickedUnit,
    actions: [{ action: 'SELECT', bundleId: primaryAlias }, { action: 'STOP' }],
  }).decisions[1].actions;
  assert.equal(afterOneHasPicked.find((r) => r.action === 'STOP').logit, 1);

  const evaluate = ({ bundleIds }) => {
    if (!bundleIds.length) return 0;
    if (bundleIds.length === 1 && bundleIds[0] === primaryAlias) return 2.0;
    return -0.5;
  };
  const trained = await trainSubgraphPolicy([ep1, ep2], {
    familySplits: { 'fixture-family': 'train' },
    evaluate,
    calibrateEmptyStop: true,
    iterations: 25,
    samples: 6,
    learningRate: 0.25,
    seed: 5,
  });
  assert.equal(trained.deployment.emptyStopBias, 0);
  assert.ok(trained.deployment.rawMeanGreedyReward > 1.5);
  assert.ok(Math.abs(trained.weights[13]) > 1e-6 || Math.abs(trained.weights[14]) > 1e-6);
  const greedy = selectSubgraphs(ep1, { plan: 'A', weights: trained.weights });
  assert.deepEqual(greedy.bundleIds, [primaryAlias]);
});

test('EXPAND scores a feasible two-hop continuation and honors the remaining budget and admission mask', () => {
  const fixtureData = fixture();
  const view = structuredClone(fixtureData.view);
  const aliasById = new Map(
    Object.entries(fixtureData.bundleIdByAlias).map(([alias, id]) => [id, alias]),
  );
  const [seed, bridge, target, blocked] = [
    'primary', 'secondary', 'duplicate', 'future',
  ].map((id) => view.bundles.find((row) => row.id === aliasById.get(id)));
  const link = (row) => ({ id: row.id, direction: 'forward' });
  view.budgets.maxCards = 1;
  seed.hotspot = 0.2;
  seed.neighbors = [link(bridge), link(blocked)];
  bridge.hotspot = 0.05;
  bridge.neighbors = [link(target)];
  target.hotspot = 0.95;
  const weights = [0, 1, 0, 0, 0, 0, 0, -0.04, 1, 0, 0, 0, 0, 0, 0];
  const choice = inspectLinearPolicy(view, {
    coefficients: { beta: 0, gamma: 0 },
    weights,
  });
  assert.deepEqual(
    choice.trace.map(({ action, bundleId }) => [action, bundleId]),
    [
      ['EXPAND', seed.id],
      ['EXPAND', bridge.id],
      ['SELECT', target.id],
      ['STOP', undefined],
    ],
  );
  assert.deepEqual(choice.trace[0].revealed, [bridge.id]);
  assert.ok(choice.decisions[0].actions.some(({ action }) => action === 'STOP'));
  assert.ok(choice.decisions[0].actions.every(({ bundleId }) => bundleId !== target.id));

  const oneHop = selectSubgraphs(
    { ...view, budgets: { ...view.budgets, maxExpansions: 1 } },
    { plan: 'A', coefficients: { beta: 0, gamma: 0 }, weights },
  );
  assert.deepEqual(oneHop.bundleIds, [seed.id]);
  assert.deepEqual(oneHop.trace.map(({ action }) => action), ['SELECT', 'STOP']);
});

test('downstream utility caps hotspot recall by maxCards and floors overhead scales by budgets', () => {
  const docText = 'Verified source clause.';
  const sources = ['doc-1', 'doc-2', 'doc-3', 'doc-4'].map((id) => ({
    id,
    text: docText,
  }));
  const anchorFor = (documentId) => ({
    documentId,
    start: 0,
    end: 8,
    quote: docText.slice(0, 8),
  });
  const makeBundle = (id, sourceIds, pointId, text, hotspot) => ({
    id,
    topicIds: [`topic:${id}`],
    sourceIds,
    anchors: sourceIds.map(anchorFor),
    requiredAnchors: [],
    hotspot,
    action: 0.9,
    card: {
      text,
      displayedPoints: [
        {
          id: pointId,
          state: 'fact',
          anchors: sourceIds.map(anchorFor),
          requiresVerification: true,
        },
      ],
      atoms: [{ id: pointId, sourceIds }],
      branches: [],
    },
  });
  const budgets = {
    maxCards: 2,
    maxSources: 4,
    maxBriefBytes: 2000,
    maxExpansions: 2,
  };
  const prep = {
    diagnosticsSchema: 'preparation-diagnostics-1',
    caseId: 'utility-case',
    familyId: 'utility-family',
    snapshotId: 'utility-snap',
    sourceSha256: 'utility-source-sha',
    asOfTurn: 1,
    budgets,
    sources,
    bundles: [
      makeBundle('hot-1', ['doc-1'], 'pt-1', 'H'.repeat(240), 0.95),
      makeBundle('hot-2', ['doc-2', 'doc-3'], 'pt-2', 'K'.repeat(240), 0.85),
      makeBundle('filler', ['doc-4'], 'pt-3', 'Short note.', 0.0),
    ],
  };
  const { view, bundleIdByAlias } = createSubgraphControlView(
    {
      snapshotId: prep.snapshotId,
      familyId: prep.familyId,
      asOfTurn: prep.asOfTurn,
      budgets,
      seedIds: ['hot-1', 'hot-2', 'filler'],
      bundles: prep.bundles,
    },
    () => true,
  );
  const aliasByBundle = Object.fromEntries(
    Object.entries(bundleIdByAlias).map(([alias, id]) => [id, alias]),
  );
  const hotspots = Array.from({ length: 15 }, (_, index) => ({
    id: `hs-${index + 1}`,
    weight: 1,
  }));
  const reference = {
    sourceSha256: prep.sourceSha256,
    snapshotId: prep.snapshotId,
    caseId: prep.caseId,
    familyId: prep.familyId,
    hotspots,
    assessments: [
      { id: 'pt-1', grounded: true, actionable: true },
      { id: 'pt-2', grounded: true, actionable: true },
      { id: 'pt-3', grounded: true, actionable: true },
    ],
    hotspotMatches: [
      { atomId: 'pt-1', hotspotId: 'hs-1', score: 1 },
      { atomId: 'pt-2', hotspotId: 'hs-2', score: 1 },
    ],
  };
  const tightCalibration = {
    displayTextBytes: 120,
    verificationUnits: 1,
    documentHops: 1,
  };
  assert.deepEqual(budgetCalibrationFloor(budgets), {
    displayTextBytes: 2000,
    verificationUnits: 4,
    documentHops: 4,
  });
  const evaluateMetrics = prepareDownstreamUtilityMetrics({
    prep,
    view,
    bundleIdByAlias,
    reference,
    calibration: tightCalibration,
  });
  const evaluateScore = prepareDownstreamUtility({
    prep,
    view,
    bundleIdByAlias,
    reference,
    calibration: tightCalibration,
  });

  const twoHotMetrics = evaluateMetrics({
    snapshotId: prep.snapshotId,
    bundleIds: [aliasByBundle['hot-1'], aliasByBundle['hot-2']],
  });
  assert.equal(twoHotMetrics.hotspotCoverage, 1);
  assert.ok(twoHotMetrics.cognitiveOverhead < 0.55);

  const twoHotScore = evaluateScore({
    snapshotId: prep.snapshotId,
    bundleIds: [aliasByBundle['hot-1'], aliasByBundle['hot-2']],
  });
  const fillerScore = evaluateScore({
    snapshotId: prep.snapshotId,
    bundleIds: [aliasByBundle.filler],
  });
  const emptyScore = evaluateScore({
    snapshotId: prep.snapshotId,
    bundleIds: [],
  });
  assert.equal(
    twoHotScore,
    downstreamUtilityScore(twoHotMetrics),
  );
  assert.equal(emptyScore, 0);
  assert.ok(twoHotScore > fillerScore);
  assert.ok(twoHotScore > 1.5);
});

test('prepareDialecticalBundles bridges sparse disconnected passages and expands default seeds without leaking text', async () => {
  const p1 = 'delivery payment terms CANARY-PRIVATE-QUOTE alpha';
  const p2 = 'delivery schedule penalty clause bravo';
  const p3 = 'delivery inspection approval gate charlie';
  const p4 = 'delivery confirmation checklist delta';
  const count = (s) => [...s].length;
  const docAText = `${p1}\n${p2}`;
  const docBText = `${p3}\n${p4}`;
  const snapshot = {
    caseId: 'bridge-case',
    familyId: 'bridge-family',
    snapshotId: 'bridge-snap',
    roleId: 'buyer',
    asOfTurn: 2,
    documents: [
      {
        id: 'doc-a',
        availableFromTurn: 0,
        text: docAText,
        passages: [
          { id: 'pa-1', start: 0, end: count(p1), turn: 0 },
          {
            id: 'pa-2',
            start: count(p1) + 1,
            end: count(p1) + 1 + count(p2),
            turn: 1,
          },
        ],
      },
      {
        id: 'doc-b',
        availableFromTurn: 0,
        text: docBText,
        passages: [
          { id: 'pb-1', start: 0, end: count(p3), turn: 0 },
          {
            id: 'pb-2',
            start: count(p3) + 1,
            end: count(p3) + 1 + count(p4),
            turn: 1,
          },
        ],
      },
    ],
  };
  const generate = async ({ user }) => {
    const packet = JSON.parse(user);
    if (packet.stage === 'atomize') {
      return {
        text: JSON.stringify({
          items: packet.items.map(({ id, text }) => ({
            passageId: id,
            status: 'resolved',
            propositions: [
              {
                text,
                anchors: [{ passageId: id, quote: text }],
                conditions: [],
              },
            ],
          })),
        }),
      };
    }
    return {
      text: JSON.stringify({
        items: packet.pairs.map((pair) => ({
          pairId: pair.id,
          status: 'none',
          relations: [],
        })),
      }),
    };
  };
  const embed = async (texts) => texts.map((_, index) => [1, index * 0.01, 0]);
  const graph = await buildDialecticalGraph({
    snapshot,
    generate,
    embed,
    model: 'fixture-model',
  });
  const sparseGraph = { ...graph, edges: [], clusters: [] };
  const budgets = {
    maxCards: 4,
    maxSources: 4,
    maxBriefBytes: 2000,
    maxExpansions: 4,
  };

  const oneSeedPrep = await prepareDialecticalBundles(sparseGraph, {
    query: 'payment terms',
    embed,
    budgets,
    seedCount: 1,
  });
  assert.equal(oneSeedPrep.view.seedIds.length, 1);
  const seedBundle = oneSeedPrep.view.bundles.find(
    (row) => row.id === oneSeedPrep.view.seedIds[0],
  );
  assert.ok(seedBundle.neighbors.length > 0);
  const reachable = new Set(oneSeedPrep.view.seedIds);
  const queue = [...oneSeedPrep.view.seedIds];
  while (queue.length) {
    const id = queue.shift();
    const row = oneSeedPrep.view.bundles.find((item) => item.id === id);
    for (const edge of row?.neighbors ?? []) {
      if (!reachable.has(edge.id)) {
        reachable.add(edge.id);
        queue.push(edge.id);
      }
    }
  }
  assert.ok(reachable.size > 1);
  assert.ok(!JSON.stringify(oneSeedPrep.view).includes('CANARY-PRIVATE-QUOTE'));

  const defaultSeedPrep = await prepareDialecticalBundles(sparseGraph, {
    query: 'delivery terms',
    embed,
    budgets,
  });
  assert.equal(defaultSeedPrep.view.seedIds.length, 4);
});

test('SELECT logits are invariant to graph distance and score mean actionability', () => {
  const baseView = structuredClone(
    fixture({ seedIds: ['primary', 'secondary'] }).view,
  );
  const primaryAlias = baseView.bundles.find((b) => b.hotspot === 0.9).id;
  const secondaryBundle = baseView.bundles.find(
    (b) => b.hotspot === 0.7 && b.uncertainty === 0,
  );
  secondaryBundle.action = 0.2;
  const shiftedView = structuredClone(baseView);
  const shiftedSecondary = shiftedView.bundles.find(
    (b) => b.id === secondaryBundle.id,
  );
  shiftedSecondary.forwardDistance = 5;
  shiftedSecondary.backwardDistance = 5;

  const testWeights = [
    0.1, 0.8, 0.6, 0.2, -0.3, -0.2, -0.3, 0, 0.5, 0.1, -0.9, 0.1, 0, 0.1, 0.2,
  ];
  const a1 = inspectLinearPolicy(baseView, {
    weights: testWeights,
    actions: [{ action: 'STOP' }],
  }).decisions[0].actions.find(
    (row) => row.action === 'SELECT' && row.bundleId === secondaryBundle.id,
  );
  const a2 = inspectLinearPolicy(shiftedView, {
    weights: testWeights,
    actions: [{ action: 'STOP' }],
  }).decisions[0].actions.find(
    (row) => row.action === 'SELECT' && row.bundleId === secondaryBundle.id,
  );
  assert.equal(a1.logit, a2.logit);

  const primaryBundle = baseView.bundles.find((b) => b.id === primaryAlias);
  primaryBundle.action = 1.0;
  const meanActUnit = [0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const step2 = inspectLinearPolicy(baseView, {
    weights: meanActUnit,
    actions: [{ action: 'SELECT', bundleId: primaryAlias }, { action: 'STOP' }],
  }).decisions[1].actions.find(
    (row) => row.action === 'SELECT' && row.bundleId === secondaryBundle.id,
  );
  assert.ok(Math.abs(step2.logit - -0.4) < 1e-9);
});

test('L2S trainSubgraphPolicy is deterministic, checks splits, and avoids empty collapse', async () => {
  const { view } = fixture();
  const options = {
    algorithm: 'l2s',
    iterations: 20,
    samples: 4,
    seed: 11,
    familySplits: { 'fixture-family': 'train' },
    evaluate: ({ bundleIds }) => {
      assert.ok(
        bundleIds.every((id) => !['B000003', 'B000004'].includes(id)),
      );
      if (!bundleIds.length) return 0;
      return bundleIds.includes('B000001') ? 1.8 : 0.4;
    },
  };
  const policy1 = await trainSubgraphPolicy([view], options);
  const policy2 = await trainSubgraphPolicy([view], options);
  assert.deepEqual(policy1, policy2);
  assert.equal(policy1.version, SUBGRAPH_POLICY_VERSION);
  assert.equal(policy1.algorithm, 'l2s');
  assert.equal(policy1.featureNames.length, SUBGRAPH_POLICY_WEIGHT_COUNT);
  const selected = selectSubgraphs(view, { plan: 'A', weights: policy1.weights });
  assert.ok(selected.bundleIds.includes('B000001'));
  await assert.rejects(
    trainSubgraphPolicy([view], {
      ...options,
      familySplits: { 'fixture-family': 'dev' },
    }),
    /only families assigned to train/,
  );
});

test('value-calibrated beam search honors budgets, explicit STOP, and beats greedy on multi-step gain', () => {
  const { view } = fixture({
    budgets: { maxCards: 2, maxSources: 2, maxBriefBytes: 100, maxExpansions: 2 },
    seedIds: ['primary', 'noise'],
  });
  const weights = [
    0.05, 1.0, 0.5, 0, -0.5, -0.3, -0.2, 0.2, 0.9, 0.2, 0.1, 0.2, 0, 0.1, 0.2,
  ];
  const greedy = selectSubgraphs(view, {
    plan: 'A',
    weights,
    decoding: 'greedy',
  });
  const beam = selectSubgraphs(view, {
    plan: 'A',
    weights,
    decoding: 'beam',
    beamWidth: 4,
  });
  assert.equal(beam.trace.at(-1).action, 'STOP');
  assert.ok(beam.bundleIds.length <= view.budgets.maxCards);
  assert.ok(beam.utility.costs.sources <= view.budgets.maxSources);
  assert.ok(beam.utility.costs.textBytes <= view.budgets.maxBriefBytes);
  assert.ok(beam.trace.filter((t) => t.action === 'EXPAND').length <= view.budgets.maxExpansions);
  assert.ok(beam.bundleIds.length >= 1);
  assert.ok(beam.utility.scalar >= greedy.utility.scalar - 1e-9);
});

test('boundedOracleSearch and auditLocalDecisions classify step errors and runTrainLofoBenchmark enforces train split', async () => {
  const { view } = fixture();
  const evaluate = ({ bundleIds }) => {
    if (!bundleIds.length) return 0;
    let total = bundleIds.includes('B000000') ? 1.0 : 0;
    if (bundleIds.includes('B000001')) total += 0.9;
    if (bundleIds.includes('B000005')) total -= 1.2;
    return total;
  };
  const oracle = await boundedOracleSearch(view, evaluate);
  assert.equal(oracle.diagnostics.isGuaranteedLowerBound, true);
  assert.ok(oracle.overallBest.reward >= 1.9 - 1e-9);

  const highStopWeights = Array(SUBGRAPH_POLICY_WEIGHT_COUNT).fill(0);
  highStopWeights[12] = 5;
  const prematureAudit = await auditLocalDecisions(view, evaluate, {
    weights: highStopWeights,
  });
  assert.ok(prematureAudit.totalRegret > 0.5);
  assert.ok(prematureAudit.errorCounts.premature_stop >= 1);

  await assert.rejects(
    runTrainLofoBenchmark({
      artifact: {
        schemaVersion: 'selection-frozen-candidates-1',
        split: 'train',
        digest: 'bad',
        bySnapshot: {},
      },
      references: { frozenCandidatesSha256: 'bad' },
      splitPlan: {
        schemaVersion: 'negotiation-pilot-family-splits-1',
        planAFamilySplits: { 'fixture-family': 'dev' },
      },
    }),
    /digest mismatch/,
  );
});
