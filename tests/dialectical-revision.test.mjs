import assert from 'node:assert/strict';
import test from 'node:test';
import {
  dialecticalFixture,
  fixtureEmbed,
  fixtureGenerate,
} from '../dialectical-pipeline/fixtures/dialectical-assistance.mjs';
import {
  sealDialecticalSnapshot,
  buildDialecticalGraph,
} from '../dialectical-pipeline/graph/dialectical-graph.mjs';
import {
  prepareDialecticalBundles,
  preparationReplayInput,
  runDialecticalAssistance,
} from '../dialectical-pipeline/pipeline.mjs';
import { runNegotiationChatbot } from '../dialectical-pipeline/evaluation/negotiation-chatbot-baselines.mjs';
import { scorePreparationDiagnostics } from '../dialectical-pipeline/evaluation/negotiation-prep-replay.mjs';
import {
  prepareDownstreamUtility,
  prepareDownstreamUtilityMetrics,
} from '../dialectical-pipeline/selection/downstream-utility.mjs';
import { SUBGRAPH_POLICY_WEIGHT_COUNT } from '../dialectical-pipeline/selection/subgraph-selector.mjs';
import { trainAssistanceSelector } from '../dialectical-pipeline/run.mjs';

const fixture = dialecticalFixture();
const builder = {
  model: 'fixture',
  generate: fixtureGenerate,
  options: { plan: 'A' },
};

test('Plan A uses frozen train utility and falls back before generation when references are absent', async () => {
  const [train, heldOut] = fixture.cases;
  const cases = [train, heldOut];
  const familySplits = {
    [train.snapshot.familyId]: 'train',
    [heldOut.snapshot.familyId]: 'test',
  };
  const budgets = fixture.config.budgets;
  const calibration = {
    displayTextBytes: 1000,
    verificationUnits: 4,
    documentHops: 4,
  };
  const options = {
    policies: { plan: 'A', weights: Array(SUBGRAPH_POLICY_WEIGHT_COUNT).fill(100) },
    cases,
    familySplits,
    builder,
    embed: fixtureEmbed,
    budgets,
    training: { iterations: 8, samples: 6, seed: 2 },
  };
  const fixtureGraph = await buildDialecticalGraph({
    ...builder,
    snapshot: train.snapshot,
    embed: fixtureEmbed,
  });
  const sourceBefore = JSON.stringify(fixtureGraph);
  const candidates = await prepareDialecticalBundles(fixtureGraph, {
    query: train.query,
    embed: fixtureEmbed,
    budgets,
  });
  const prep = preparationReplayInput(fixtureGraph, candidates, budgets);
  const points = candidates.bundles.flatMap(({ card }) => card.displayedPoints);
  const reference = {
    ...fixtureGraph.snapshot,
    hotspots: [{ id: 'inspection-gate', weight: 2 }],
    assessments: points.map(({ id, state }) => ({
      id,
      grounded: true,
      actionable: state === 'open_dependency',
    })),
    hotspotMatches: points
      .filter(
        ({ id, anchors }) =>
          id.endsWith(':focus') &&
          anchors.some(({ quote }) => quote.includes('inspection passes')),
      )
      .map(({ id }) => ({
        atomId: id,
        hotspotId: 'inspection-gate',
        score: 1,
      })),
  };
  const evaluator = prepareDownstreamUtility({
    prep,
    ...candidates,
    reference,
    calibration,
  });
  const bundle = candidates.view.bundles.find(
    (row) =>
      !row.blockedReasons.length &&
      candidates.bundleIdByAlias[row.id] ===
        reference.hotspotMatches[0].atomId.replace(/:focus$/u, ''),
  );
  assert.ok(bundle);
  assert.equal(evaluator({ snapshotId: prep.snapshotId, bundleIds: [] }), 0);
  assert.ok(
    evaluator({ snapshotId: prep.snapshotId, bundleIds: [bundle.id] }) > 0,
  );
  assert.throws(
    () => evaluator({ snapshotId: heldOut.snapshot.snapshotId, bundleIds: [] }),
    /unauthorized bundle/,
  );
  const noCalls = {
    ...builder,
    async generate() {
      throw new Error('No model calls expected.');
    },
  };
  const fallback = await trainAssistanceSelector({
    ...options,
    builder: noCalls,
  });
  assert.equal(fallback.selector.plan, 'B');
  assert.equal(fallback.selector.weights, undefined);
  assert.equal(fallback.policy.fallbackReason, 'no_independent_train_utility');
  const refs = (snapshotId, row) => ({
    schemaVersion: 'train-downstream-utility-1',
    calibration,
    bySnapshot: { [snapshotId]: row },
  });
  await assert.rejects(
    () =>
      trainAssistanceSelector({
        ...options,
        builder: noCalls,
        references: refs(heldOut.snapshot.snapshotId, {
          ...reference,
          ...heldOut.snapshot,
        }),
      }),
    /exclusively to train/,
  );
  const fitted = await trainAssistanceSelector({
    ...options,
    references: refs(train.snapshot.snapshotId, reference),
  });
  assert.equal(fitted.selector.plan, 'A');
  assert.equal(fitted.policy.rewardSource, 'train-split-downstream-utility');
  assert.deepEqual(fitted.trainedPolicy.trainingFamilyIds, [
    train.snapshot.familyId,
  ]);
  assert.ok(fitted.selector.weights.every((value) => value !== 100));
  assert.equal(JSON.stringify(fixtureGraph), sourceBefore);
});

test('selected-card wording can change, structural bindings stay fixed, and malformed output falls back', async () => {
  const row = fixture.cases[0];
  const args = {
    ...row,
    familySplits: fixture.familySplits,
    builder,
    embed: fixtureEmbed,
    chatbot: { model: 'fixture', generate: fixtureGenerate },
    budgets: fixture.config.budgets,
  };
  const template = await runDialecticalAssistance(args);
  assert.doesNotMatch(
    template.arms.dialectical_assist.content,
    /Party B states "Party B/u,
  );
  const stages = [];
  const generate = async ({ user }) => {
    const { stage, slots } = JSON.parse(user);
    stages.push(stage);
    assert.ok(slots.every(({ evidence }) => evidence.length > 0));
    assert.equal(
      new Set(slots.map(({ id }) => id.split(':')[0])).size,
      template.bundleIds.length,
    );
    if (stage === 'decision-card-synthesis-review') {
      assert.ok(
        slots.every(
          ({ proposedText }) => proposedText && !/[<>]/u.test(proposedText),
        ),
      );
      return {
        text: JSON.stringify({ acceptedIds: slots.map(({ id }) => id) }),
      };
    }
    return {
      text: JSON.stringify({
        rows: slots.map(({ id, text }) => ({
          id,
          text: text.replace('Check first', 'First check'),
        })),
      }),
    };
  };
  const rewritten = await runDialecticalAssistance({
    ...args,
    rendering: { mode: 'synthesis', model: 'frozen', generate },
  });
  assert.deepEqual(stages, [
    'decision-card-synthesis',
    'decision-card-synthesis-review',
  ]);
  assert.equal(rewritten.arms.dialectical_assist.wordingStatus, 'synthesized');
  assert.notEqual(
    rewritten.arms.dialectical_assist.content,
    template.arms.dialectical_assist.content,
  );
  const structure = ({ brief: { cards } }) =>
    cards.map((c) => ({
      anchors: c.provenancePills,
      conditions: c.criticalConditions.map(({ text: _text, ...item }) => item),
      states: [
        c.conflictFocus.state,
        ...c.copilotMoves.map(({ state }) => state),
      ],
    }));
  assert.deepEqual(
    structure(rewritten.arms.dialectical_assist),
    structure(template.arms.dialectical_assist),
  );
  const manipulated = await runDialecticalAssistance({
    ...args,
    rendering: {
      mode: 'synthesis',
      model: 'frozen',
      async generate({ user }) {
        return {
          text: JSON.stringify({
            rows: JSON.parse(user).slots.map(({ id, text }) => ({
              id,
              text,
              appliesTo: 'target',
            })),
          }),
        };
      },
    },
  });
  assert.equal(
    manipulated.arms.dialectical_assist.wordingStatus,
    'invalid_synthesis',
  );
  assert.equal(
    manipulated.arms.dialectical_assist.content,
    template.arms.dialectical_assist.content,
  );
});

test('card-level hop counting collapses repeated citation links and verification flags are explicit', () => {
  const sources = [
    { id: 'a', text: 'abc' },
    { id: 'b', text: 'def' },
  ];
  const a = { documentId: 'a', start: 0, end: 3, quote: 'abc' };
  const b = { documentId: 'b', start: 0, end: 3, quote: 'def' };
  const points = [
    {
      id: 'focus',
      cardId: 'card',
      anchors: [a, b],
      requiresVerification: false,
    },
    { id: 'condition', cardId: 'card', anchors: [a] },
    {
      id: 'verify',
      cardId: 'card',
      anchors: [a, b, a],
      requiresVerification: true,
    },
  ];
  const { cognitiveOverhead } = scorePreparationDiagnostics({
    points,
    sources,
    content: 'card',
  });
  assert.equal(cognitiveOverhead.documentHops, 1);
  assert.equal(cognitiveOverhead.verificationUnits, 1);
  assert.equal(cognitiveOverhead.distinctEvidenceSpans, 2);
});

test('long-context citations resolve repeats with a locator and count unresolved points as ungrounded', async () => {
  const text = '📦 Loading Monday.\nDelivery Monday.';
  const sealed = sealDialecticalSnapshot({
    caseId: 'case',
    familyId: 'family',
    snapshotId: 'snapshot',
    roleId: 'role',
    asOfTurn: 0,
    documents: [{ id: 'source', text, availableFromTurn: 0 }],
  });
  const citations = [
    { line: 2 },
    { context: 'Loading Monday.' },
    {},
    { quote: 'Tuesday' },
  ];
  const arm = await runNegotiationChatbot({
    mode: 'chatbot_long_context',
    sealed,
    query: 'delivery',
    model: 'fixture',
    async generate() {
      return {
        text: JSON.stringify({
          points: citations.map((cue) => ({
            text: 'Check the date.',
            citations: [{ sourceId: 'source', quote: 'Monday', ...cue }],
          })),
        }),
      };
    },
  });
  assert.equal(arm.status, 'completed');
  const [line, context, ambiguous, invalid] = arm.points;
  assert.equal(
    line.anchors[0].start,
    Array.from(text.split('\n')[0] + '\nDelivery ').length,
  );
  assert.equal(context.anchors[0].start, Array.from('📦 Loading ').length);
  assert.equal(ambiguous.invalidCitations, 0);
  assert.equal(ambiguous.ambiguousCitations, 1);
  assert.equal(invalid.invalidCitations, 1);
  const metrics = scorePreparationDiagnostics({
    points: [line, context, ambiguous],
    sources: sealed.documents,
    content: arm.content,
    reference: {
      assessments: [line, context, ambiguous].map(({ id }) => ({
        id,
        grounded: true,
      })),
    },
  });
  assert.equal(metrics.citationDiagnostics.ambiguousPoints, 1);
  assert.equal(metrics.effectiveResponse.faithfulness.unjudged, 0);
  assert.equal(metrics.effectiveResponse.faithfulness.assessed, 3);
  assert.ok(
    Math.abs(metrics.cognitiveOverhead.misleadingNoiseRate - 1 / 3) < 1e-12,
  );
});

test('graph_plus_raw retains edge-endpoint standalones and verify-mode ambiguous nodes, scopes generic prompts, and enforces distinct-hotspot precision', async () => {
  const [train] = fixture.cases;
  const baseGraph = await buildDialecticalGraph({
    ...builder,
    snapshot: train.snapshot,
    embed: fixtureEmbed,
  });
  // Add an ambiguous proposition to the frozen graph clone (preserving passage hash)
  const extraPassage = baseGraph.passages.at(-1);
  const withAmbiguous = {
    ...baseGraph,
    propositions: [
      ...baseGraph.propositions,
      {
        id: `prop:${extraPassage.id}:amb`,
        passageId: extraPassage.id,
        documentId: extraPassage.documentId,
        text: extraPassage.text,
        status: 'ambiguous',
        speaker: extraPassage.speaker,
        party: extraPassage.party,
        turn: extraPassage.turn,
        anchors: [extraPassage.anchor],
        conditions: [],
        scopePassageIds: [extraPassage.id],
      },
    ],
  };
  const budgets = fixture.config.budgets;
  const gpr = await prepareDialecticalBundles(withAmbiguous, {
    query: train.query,
    embed: fixtureEmbed,
    budgets,
    candidateMode: 'graph_plus_raw',
  });
  const ambBundle = gpr.bundles.find((b) =>
    b.id.endsWith(`prop:${extraPassage.id}:amb`),
  );
  assert.ok(ambBundle);
  assert.equal(ambBundle.status, 'ambiguous');
  assert.equal(ambBundle.mode, 'verify');
  assert.equal(ambBundle.decisionCard.conflictFocus.state, 'open_dependency');
  for (const edge of withAmbiguous.edges) {
    assert.ok(
      gpr.bundles.some((b) => b.id === `card:${edge.from}`),
      'edge endpoint keeps standalone candidate in graph_plus_raw',
    );
  }
  const genericMoves = ambBundle.card.displayedPoints.filter(
    (pt) => pt.isGenericPrompt === true,
  );
  assert.equal(genericMoves.length, 1);

  const prep = preparationReplayInput(withAmbiguous, gpr, budgets);
  const points = gpr.bundles.flatMap(({ card }) => card.displayedPoints);
  const edgeTargetFocus = gpr.bundles.filter(
    (b) => b.id.startsWith('card:prop:') && b.card.displayedPoints.length >= 2,
  );
  assert.ok(edgeTargetFocus.length >= 2);
  const [b1, b2] = edgeTargetFocus;
  const reference = {
    ...withAmbiguous.snapshot,
    hotspots: [
      { id: 'h-shared', weight: 2 },
      { id: 'h-other', weight: 1 },
    ],
    assessments: points.map(({ id }) => ({
      id,
      grounded: true,
      actionable: true,
    })),
    hotspotMatches: [
      { atomId: b1.card.displayedPoints[0].id, hotspotId: 'h-shared', score: 1 },
      { atomId: b2.card.displayedPoints[0].id, hotspotId: 'h-shared', score: 1 },
    ],
  };
  const diagSubst = scorePreparationDiagnostics({
    points: b1.card.displayedPoints,
    content: b1.card.text,
    sources: withAmbiguous.documents,
    reference,
    hotspotScope: 'substantive',
  });
  const diagAll = scorePreparationDiagnostics({
    points: b1.card.displayedPoints,
    content: b1.card.text,
    sources: withAmbiguous.documents,
    reference,
    hotspotScope: 'all_points',
  });
  assert.equal(diagSubst.hotspotCoverage.precision, 1);
  assert.ok(diagAll.hotspotCoverage.precision < 1);

  const calibration = {
    displayTextBytes: 2400,
    verificationUnits: 4,
    documentHops: 4,
  };
  const metricsFn = prepareDownstreamUtilityMetrics({
    prep,
    view: gpr.view,
    bundleIdByAlias: gpr.bundleIdByAlias,
    reference,
    calibration,
  });
  const a1 = gpr.view.bundles.find((x) => gpr.bundleIdByAlias[x.id] === b1.id).id;
  const a2 = gpr.view.bundles.find((x) => gpr.bundleIdByAlias[x.id] === b2.id).id;
  // Selecting two bundles that only match the SAME single hotspot yields cardPrecision = 1/2,
  // so distinct-hotspot recall=2/3 and precision=1/2 -> budgetF1 = 4/7 (not 4/5 from inflated prec=1).
  const duplicateMetrics = metricsFn({
    snapshotId: prep.snapshotId,
    bundleIds: [a1, a2],
  });
  const expectedRecall = 2 / 3;
  const expectedPrec = 0.5;
  const expectedF1 =
    (2 * expectedPrec * expectedRecall) / (expectedPrec + expectedRecall);
  assert.ok(Math.abs(duplicateMetrics.hotspotCoverage - expectedF1) < 1e-12);
});

test('bare zero-condition support edges remain in adjacency neighbors without swallowing endpoint standalone cards', async () => {
  const docA =
    'Part III requires downstream reporting of industrial processing fields for covered inorganic byproducts.';
  const docB =
    'Manufacturers must report primary production volume unless a specific regulatory exemption applies.';
  const snapshot = {
    caseId: 'support-case',
    familyId: 'support-family',
    snapshotId: 'support-snap',
    roleId: 'reviewer',
    asOfTurn: 1,
    documents: [
      { id: 'doc-a', availableFromTurn: 0, text: docA },
      { id: 'doc-b', availableFromTurn: 1, text: docB },
    ],
  };
  const baseGraph = await buildDialecticalGraph({
    model: 'fixture',
    snapshot,
    embed: fixtureEmbed,
    generate: async ({ user }) => {
      const pkt = JSON.parse(user);
      if (pkt.stage === 'atomize') {
        return {
          text: JSON.stringify({
            items: pkt.items.map(({ id, text }) => ({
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
      const [pair] = pkt.pairs;
      return {
        text: JSON.stringify({
          items: [
            {
              pairId: pair.id,
              status: 'resolved',
              relations: [
                {
                  type: 'support',
                  from: pair.from,
                  to: pair.to,
                  anchors: [
                    { passageId: 'doc-a:p1', quote: docA },
                    { passageId: 'doc-b:p1', quote: docB },
                  ],
                  actor: null,
                  attributedActor: null,
                  targetKind: null,
                  conditions: [],
                },
              ],
            },
          ],
        }),
      };
    },
  });
  const prepDefault = await prepareDialecticalBundles(baseGraph, {
    query: 'downstream reporting exemption',
    embed: fixtureEmbed,
    budgets: fixture.config.budgets,
    candidateMode: 'graph_only',
  });
  assert.equal(prepDefault.bundles.length, 2);
  assert.ok(
    prepDefault.bundles.every((b) => b.nodeIds.length === 1),
    'bare zero-condition support edge must not emit a multi-point relation card or swallow endpoints',
  );
  assert.ok(
    prepDefault.view.bundles.every((b) => b.neighbors.length >= 1),
    'support adjacency must still connect the two endpoint cards',
  );
  const prepWithBare = await prepareDialecticalBundles(baseGraph, {
    query: 'downstream reporting exemption',
    embed: fixtureEmbed,
    budgets: fixture.config.budgets,
    candidateMode: 'graph_only',
    includeBareSupportCards: true,
  });
  assert.ok(prepWithBare.bundles.some((b) => b.nodeIds.length === 2));
});
