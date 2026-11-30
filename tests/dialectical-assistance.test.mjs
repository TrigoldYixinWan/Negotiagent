import assert from 'node:assert/strict';
import test from 'node:test';
import {
  dialecticalFixture,
  fixtureAttackPairs,
  fixtureEmbed,
  fixtureGenerate,
  fixtureReference,
} from './fixtures/dialectical-assistance.mjs';
import {
  auditDialecticalCandidateRecall,
  sealDialecticalSnapshot,
  validateDialecticalAnchor,
} from '../lib/dialectical-graph.mjs';
import {
  evaluateDialecticalAssistance,
  prepareDialecticalBundles,
  runDialecticalAssistance,
} from '../lib/dialectical-assistance.mjs';
import {
  scorePreparationDiagnostics,
  scorePreparationSet,
} from '../lib/negotiation-prep-replay.mjs';
import {
  validateNegotiationStudyEvent,
  prepareNegotiationStudy,
} from '../lib/negotiation-study.mjs';
import {
  parseSemanticArgumentOutput,
  scoreSemanticArgumentOutput,
} from '../lib/semantic-argument-evaluation.mjs';
import { runNegotiationChatbotComparison } from '../scripts/semantic-link-experiment.mjs';
import { runNegotiationChatbot } from '../dialectical-pipeline/evaluation/negotiation-chatbot-baselines.mjs';

const fixture = dialecticalFixture();

test('the faithfulness denominator includes wrong citation locators and unresolved repeated quotes', async () => {
  const text = '📦 Loading Monday.\nDelivery Monday.';
  const sealed = sealDialecticalSnapshot({
    caseId: 'case',
    familyId: 'family',
    snapshotId: 'snapshot',
    roleId: 'role',
    asOfTurn: 0,
    documents: [{ id: 'source', text, availableFromTurn: 0 }],
  });
  const locators = [
    { line: 2 },
    { line: 3 },
    { context: 'Not here Monday.' },
    {},
    { line: 2, context: 'Loading Monday.' },
  ];
  const arm = await runNegotiationChatbot({
    mode: 'chatbot_long_context',
    sealed,
    query: 'delivery',
    model: 'fixture',
    async generate() {
      return {
        text: JSON.stringify({
          points: locators.map((locator) => ({
            text: 'Check Monday.',
            citations: [{ sourceId: 'source', quote: 'Monday', ...locator }],
          })),
        }),
      };
    },
  });
  assert.equal(arm.status, 'completed');
  assert.deepEqual(
    arm.points.map(({ invalidCitations, ambiguousCitations, anchors }) => [
      invalidCitations,
      ambiguousCitations,
      anchors.length,
    ]),
    [
      [0, 0, 1],
      [1, 0, 0],
      [1, 0, 0],
      [0, 1, 0],
      [1, 0, 0],
    ],
  );
  assert.equal(
    arm.points[0].anchors[0].start,
    Array.from('📦 Loading Monday.\nDelivery ').length,
  );
  const diagnostics = scorePreparationDiagnostics({
    points: arm.points,
    sources: sealed.documents,
    content: arm.content,
    reference: {
      assessments: arm.points.map(({ id }) => ({ id, grounded: true })),
    },
  });
  assert.deepEqual(diagnostics.citationDiagnostics, {
    ambiguousPoints: 1,
    invalidPoints: 3,
  });
  assert.deepEqual(diagnostics.effectiveResponse.faithfulness, {
    rate: 0.2,
    passed: 1,
    assessed: 5,
    unjudged: 0,
  });
  assert.equal(diagnostics.cognitiveOverhead.misleadingNoiseRate, 0.8);
});

function run(row, opts = {}) {
  const {
    budgets,
    graph: options,
    selector,
    chatbotBudgets,
    model,
  } = fixture.config;
  return runDialecticalAssistance({
    ...row,
    familySplits: fixture.familySplits,
    builder: { generate: fixtureGenerate, model, options },
    chatbot: { generate: fixtureGenerate, model, budgets: chatbotBudgets },
    selector,
    budgets,
    embed: fixtureEmbed,
    ...opts,
  });
}

test('graph → guarded selection → accessible evidence → independent three-arm replay', async () => {
  const row = fixture.cases[0];
  const executed = await run(row, {
    builder: {
      model: 'frozen',
      generate: fixtureGenerate,
      options: { plan: 'A' },
      snapshot: fixture.cases[1].snapshot,
    },
  });
  assert.equal(executed.graph.snapshot.snapshotId, row.snapshot.snapshotId);
  assert.equal(executed.graph.edges[0].targetKind, 'conclusion');
  assert.equal(
    auditDialecticalCandidateRecall(executed.graph, fixtureAttackPairs).passed,
    true,
  );
  assert.equal(executed.selection.trace.at(-1).action, 'STOP');
  assert.ok(
    executed.bundleIds.length &&
      executed.bundleIds.length <= fixture.config.budgets.maxCards,
  );
  assert.ok(
    executed.arms.dialectical_assist.brief.cards[0].criticalConditions.length,
  );
  assert.ok(!JSON.stringify(executed).includes('FUTURE-MARKER-PRIVATE'));
  assert.ok(!JSON.stringify(executed).includes('ROLE-MARKER-PRIVATE'));
  const docs = new Map(executed.graph.documents.map((doc) => [doc.id, doc]));
  for (const { anchors } of executed.arms.dialectical_assist.points) {
    assert.ok(
      anchors.length &&
        anchors.every((anchor) => validateDialecticalAnchor(anchor, docs)),
    );
  }
  const persistedScore = scorePreparationSet(
    executed.prep,
    null,
    executed.bundleIds,
  );
  assert.ok(
    persistedScore.costs.briefBytes <= fixture.config.budgets.maxBriefBytes,
  );
  const frozenBefore = JSON.stringify(executed.graph);
  const gold = fixtureReference(executed);
  const report = evaluateDialecticalAssistance(executed, gold);
  assert.equal(
    report.dialectical_assist.effectiveResponse.faithfulness.rate,
    1,
  );
  assert.equal(
    report.chatbot_long_context.cognitiveOverhead.misleadingNoiseRate,
    0.5,
  );
  assert.equal(report.chatbot_hybrid_rag.hotspotCoverage.weightedRecall, 0.75);
  assert.equal(JSON.stringify(executed.graph), frozenBefore);
  assert.throws(
    () =>
      evaluateDialecticalAssistance(executed, {
        ...gold,
        snapshotId: 'future',
      }),
    /frozen/,
  );
  await assert.rejects(() => run(row, { split: 'train' }), /research split/);
  const modified = structuredClone(executed.graph);
  modified.documents[0].text = 'tampered';
  await assert.rejects(
    () =>
      prepareDialecticalBundles(modified, {
        query: row.query,
        budgets: fixture.config.budgets,
      }),
    /modified/,
  );
});

test('each chatbot packs its context independently and honors its own input failure', async () => {
  const { query, snapshot } = fixture.cases[0];
  const sealed = sealDialecticalSnapshot(snapshot);
  const options = {
    sealed,
    query,
    model: 'shared',
    generate: fixtureGenerate,
    embed: fixtureEmbed,
    budgets: { maxInput: 8000 },
  };
  const a = await runNegotiationChatbotComparison(options);
  const b = await runNegotiationChatbotComparison({
    ...options,
    armBudgets: { chatbot_long_context: { maxInput: 1 } },
  });
  assert.equal(b[0].status, 'input_budget_exceeded');
  assert.equal(a[1].status, 'completed');
  assert.equal(b[1].status, a[1].status);
  assert.deepEqual(a[1].sourceIds, b[1].sourceIds);
  assert.equal(a[1].content, b[1].content);
});

test('overhead separates bad anchors, allowed contingency, hops, and unknown semantic judgment', () => {
  const anchor = (documentId, quote) => ({
    documentId,
    start: 0,
    end: [...quote].length,
    quote,
  });
  const sources = [
    { id: 'd1', text: '🔎a' },
    { id: 'd2', text: 'bb' },
  ];
  const input = {
    sources,
    content: 'shown',
    points: [
      { id: 'p1', anchors: [anchor('d1', '🔎a'), anchor('d2', 'bb')] },
      { id: 'p2', anchors: [anchor('d2', 'bb')] },
      { id: 'p3', anchors: [anchor('d1', 'fake')] },
      { id: 'p4', anchors: [anchor('d1', '🔎a')] },
    ],
    reference: {
      hotspots: [
        { id: 'h1', weight: 4 },
        { id: 'h2', weight: 1 },
      ],
      hotspotMatches: [
        { atomId: 'p1', hotspotId: 'h1', score: 1 },
        { atomId: 'p4', hotspotId: 'h1', score: 1 },
      ],
      assessments: [
        { id: 'p1', grounded: true },
        { id: 'p2', grounded: true, reasonableContingency: true },
        { id: 'p3', grounded: true },
        { id: 'p4', grounded: true, reasonableContingency: false },
      ],
    },
  };
  const metrics = scorePreparationDiagnostics(input);
  assert.equal(metrics.hotspotCoverage.weightedRecall, 0.8);
  assert.equal(metrics.hotspotCoverage.matched, 1);
  assert.equal(metrics.cognitiveOverhead.misleadingNoiseRate, 0.25);
  assert.equal(metrics.cognitiveOverhead.nonContingencyRedundancyRate, 0.5);
  assert.equal(metrics.cognitiveOverhead.documentHops, 2);
  assert.equal(metrics.cognitiveOverhead.displayTextBytes, 5);
  assert.equal(metrics.effectiveResponse.actionableSpecificity.rate, null);
});

test('point relevance credits grounded complements without duplicating hotspot coverage', () => {
  const individual = {
    id: 'individual',
    text: 'The threshold is 25,000 pounds per site and calendar year.',
  };
  const regional = {
    id: 'regional',
    text: 'The regional threshold is 25,000 pounds across all sites.',
  };
  const point = (id, text, source) => ({
    id,
    text,
    anchors: [
      {
        documentId: source.id,
        start: 0,
        end: [...source.text].length,
        quote: source.text,
      },
    ],
  });
  const threshold = point(
    'threshold', 'Check the 25,000-pound threshold.', individual,
  );
  const condition = point(
    'condition', 'Use the amount for a single site in the calendar year.', individual,
  );
  const duplicate = { ...threshold, id: 'duplicate' };
  const wrongScope = point('wrong-scope', 'Compare the total across all sites.', regional);
  const unsupported = point('unsupported', 'Apply the threshold per month.', individual);
  const invalidAnchor = { ...threshold, id: 'wrong-anchor', anchors: [] };
  const candidates = [threshold, condition, duplicate, wrongScope, unsupported, invalidAnchor];
  const reference = {
    hotspots: [
      { id: 'site-year', weight: 3 },
      { id: 'separate-topic', weight: 1 },
    ],
    assessments: candidates.map(({ id }) => ({ id, grounded: id !== unsupported.id })),
    hotspotMatches: candidates.map(({ id }) => ({
      atomId: id,
      hotspotId: 'site-year',
      score: id === wrongScope.id ? 0 : 1,
    })),
  };
  const score = (points) => scorePreparationDiagnostics({
    points,
    content: points.map(({ text }) => text).join('\n'),
    sources: [individual, regional],
    reference,
  }).hotspotCoverage;

  const baseline = score([threshold]);
  const complements = score([threshold, condition]);
  assert.equal(complements.groundedRelevantPointCount, 2);
  assert.equal(complements.groundedRelevantPointRate, 1);
  assert.equal(complements.f1, 0.6);
  assert.equal(complements.matched, 1);
  assert.equal(complements.weightedRecall, baseline.weightedRecall);
  assert.equal(complements.weightedRecall, 0.75);

  const repeated = score([threshold, condition, duplicate]);
  assert.equal(repeated.matched, 1);
  assert.equal(repeated.weightedRecall, complements.weightedRecall);

  assert.equal(score([]).groundedRelevantPointRate, 0);
  for (const excluded of [wrongScope, unsupported, invalidAnchor]) {
    const { groundedRelevantPointCount, groundedRelevantPointRate, matched } =
      score([excluded]);
    assert.equal(groundedRelevantPointCount, 0);
    assert.equal(groundedRelevantPointRate, 0);
    assert.equal(matched, 0);
  }
});

test('preparation replay counts document switches in the selected display order', () => {
  const sources = [
    { id: 'd1', text: 'a' },
    { id: 'd2', text: 'b' },
  ];
  const prep = {
    caseId: 'case',
    snapshotId: 'snapshot',
    diagnosticsSchema: 'preparation-diagnostics-1',
    sources,
    budgets: { maxCards: 2, maxSources: 2, maxBriefBytes: 100 },
    bundles: [['one', sources.slice(0, 1)], ['both', sources]].map(
      ([id, documents]) => ({
        id,
        sourceIds: documents.map((document) => document.id),
        card: {
          text: id,
          atoms: [],
          displayedPoints: documents.map(({ id: documentId, text }) => ({
            id: `${id}:${documentId}`,
            cardId: id,
            anchors: [{ documentId, quote: text, start: 0, end: 1 }],
          })),
        },
      }),
    ),
  };
  const documentHops = (ids) =>
    scorePreparationSet(prep, null, ids).diagnostics.cognitiveOverhead
      .documentHops;
  assert.equal(documentHops(['one', 'both']), 1);
  assert.equal(documentHops(['both', 'one']), 2);
  assert.equal(documentHops([]), 0);
});

test('relaxed anchors preserve endpoints and scope, while permitting contained quotes', () => {
  const sources = [
    { id: 'a', text: '🔎 Counsel rejects the proposal.' },
    { id: 'b', text: 'Proposal holds only after permits.' },
  ];
  const record = {
    sourceId: 'a',
    targetId: 'b',
    sourceQuote: 'Counsel rejects the proposal',
    targetQuote: 'Proposal holds only after permits',
    actor: 'Counsel',
    targetKind: 'conclusion',
    conditions: [
      { sourceId: 'b', quote: 'only after permits', appliesTo: 'target' },
    ],
  };
  const parse = (item) =>
    parseSemanticArgumentOutput(JSON.stringify({ arguments: [item] }), sources);
  const gold = parse(record);
  const partial = {
    ...record,
    sourceQuote: 'rejects the proposal',
    targetQuote: 'Proposal holds',
  };
  const scores = scoreSemanticArgumentOutput(gold, parse(partial));
  assert.equal(scores.arguments.tp, 0);
  assert.equal(scores.relaxedArguments.tp, 1);
  const wrong = {
    ...partial,
    conditions: [{ ...record.conditions[0], appliesTo: 'source' }],
  };
  assert.equal(
    scoreSemanticArgumentOutput(gold, parse(wrong)).relaxedArguments.tp,
    0,
  );
});

test('study export balances conditions, remaps citations and keeps probe identity in the private key', async () => {
  const runs = await Promise.all(fixture.cases.map((row) => run(row)));
  const { publicPack, privateKey } = prepareNegotiationStudy(
    runs.map(({ study }) => ({
      ...study,
      redactions: [{ original: 'Party A', replacement: 'Role A' }],
    })),
  );
  const publicJson = JSON.stringify(publicPack);
  for (const privateText of [
    'ai_error_trap',
    'fixture-family',
    'Party A',
    'buyer-memo',
    'chatbot_long_context',
  ]) {
    assert.ok(!publicJson.includes(privateText), privateText);
  }
  assert.ok(privateKey.probes.some(({ kind }) => kind === 'ai_error_trap'));
  assert.equal(privateKey.digest, publicPack.digest);
  for (let position = 0; position < 3; position++) {
    assert.deepEqual(
      ['c1', 'c2', 'c3'].map(
        (conditionId) =>
          publicPack.groups.filter(
            ({ sequence }) => sequence[position].conditionId === conditionId,
          ).length,
      ),
      [3, 3, 3],
    );
  }
  for (const scenario of publicPack.scenarios)
    for (const arm of scenario.conditions)
      for (const point of arm.points) {
        for (const anchor of point.anchors)
          assert.equal(
            [
              ...scenario.sources.find(({ id }) => id === anchor.documentId)
                .text,
            ]
              .slice(anchor.start, anchor.end)
              .join(''),
            anchor.quote,
          );
      }
  const [group] = publicPack.groups;
  const { scenarioId, conditionId } = group.sequence[0];
  const [slot] = publicPack.scenarios.find(({ id }) => id === scenarioId).slots;
  const event = {
    participantId: 'anonymous-1',
    groupId: group.id,
    scenarioId,
    conditionId,
    event: 'submit_answer',
    elapsedMs: 100,
    slotId: slot.id,
    answer: 'inspection passes',
    confidence: 0.75,
  };
  assert.ok(validateNegotiationStudyEvent(event, publicPack));
  assert.throws(
    () =>
      validateNegotiationStudyEvent({ ...event, confidence: 2 }, publicPack),
    /payload/,
  );
  assert.throws(
    () =>
      validateNegotiationStudyEvent(
        { ...event, groupId: 'unknown' },
        publicPack,
      ),
    /assigned/,
  );
});
