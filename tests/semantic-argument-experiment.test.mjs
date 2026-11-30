import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseSemanticArgumentOutput,
  prepareSemanticArgumentGold,
  scoreSemanticArgumentOutput,
} from '../lib/semantic-argument-evaluation.mjs';
import { runSemanticLinkExperiment } from '../scripts/semantic-link-experiment.mjs';

const sources = [
  { id: 'a', text: 'Board Counsel rejects the permit argument.' },
  { id: 'b', text: 'The permit authorizes work.' },
  { id: 'c', text: 'Only with permit renewal; only with incident clearance.' },
];
const condition = {
  sourceId: 'c',
  quote: 'Only with permit renewal',
  appliesTo: 'target',
};
const otherCondition = {
  sourceId: 'c',
  quote: 'only with incident clearance',
  appliesTo: 'source',
};
const answer = {
  sourceId: 'a',
  targetId: 'b',
  sourceQuote: 'rejects the permit argument',
  targetQuote: 'permit authorizes work',
  actor: 'Board Counsel',
  targetKind: 'inference',
  conditions: [condition, otherCondition],
};
const sourceIds = sources.map(({ id }) => id);
const task = {
  id: 'private-task-marker',
  family: 'private-family-marker',
  query:
    'Recover conditions and attribution for the challenge to the permit argument.',
  allowedSourceIds: sourceIds,
  evidenceSourceIds: sourceIds,
  maskedSourcePairs: [['b', 'a']],
  gold: { arguments: [answer] },
};
const config = {
  model: 'mock',
  maxContextBytes: 12_000,
  maxSources: 6,
  maxTokens: 400,
  timeoutMs: 1000,
};

function span(id, quote) {
  const source = sources.find((item) => item.id === id);
  const start = source.text.indexOf(quote);
  assert.ok(start >= 0);
  return { sentence_id: id, start, end: start + quote.length, quote };
}

const graph = {
  sentences: sources,
  argument_instances: [
    {
      id: 'masked-source-link',
      from: 'a',
      to: 'b',
      type: 'rejection',
      directed: true,
      status: 'resolved',
    },
    {
      id: 'masked-reverse-link',
      from: 'b',
      to: 'a',
      type: 'explanation',
      directed: true,
      status: 'resolved',
    },
    {
      id: 'remaining-neighbor-link',
      from: 'a',
      to: 'c',
      type: 'rejection',
      directed: true,
      status: 'resolved',
      actor: 'Board Counsel',
      actor_evidence: [span('a', 'Board Counsel')],
      source_anchor: span('a', answer.sourceQuote),
      target_anchor: span('c', condition.quote),
      target_kind: 'premise',
      conditions: [
        { ...span('c', otherCondition.quote), applies_to: 'target' },
      ],
    },
  ],
};

test('typed fields are measured on matched endpoints and same-source clauses remain distinct', () => {
  const gold = prepareSemanticArgumentGold(
    task.gold,
    sources,
    sourceIds,
    task.maskedSourcePairs,
  );
  const parse = (argumentsList) =>
    parseSemanticArgumentOutput(
      JSON.stringify({ arguments: argumentsList }),
      sources,
    );
  const correct = parse([
    {
      ...answer,
      actor: '   ＢＯＡＲＤ   Counsel ',
      conditions: [otherCondition, condition],
    },
  ]);
  assert.equal(scoreSemanticArgumentOutput(gold, correct).arguments.f1, 1);

  const partial = parse([
    { ...answer, targetKind: 'premise', conditions: [condition] },
    { ...answer, conditions: [{ ...condition, quote: 'invented clause' }] },
  ]);
  const score = scoreSemanticArgumentOutput(gold, partial);
  assert.equal(score.arguments.tp, 0);
  assert.equal(score.arguments.invalid, 1);
  assert.equal(score.anchors.tp, 1);
  assert.equal(score.actor.tp, 1);
  assert.equal(score.targetKind.tp, 0);
  assert.equal(score.conditions.tp, 0);
  const misplaced = scoreSemanticArgumentOutput(
    gold,
    parse([
      {
        ...answer,
        conditions: [{ ...condition, appliesTo: 'source' }, otherCondition],
      },
    ]),
  );
  assert.equal(misplaced.conditions.tp, 0);
  assert.equal(misplaced.arguments.tp, 0);
  assert.equal(misplaced.targetKind.tp, 1);

  const unknown = prepareSemanticArgumentGold(
    { arguments: [{ ...answer, actor: null, targetKind: null }] },
    sources,
    sourceIds,
    task.maskedSourcePairs,
  );
  assert.equal(
    scoreSemanticArgumentOutput(
      unknown,
      parse([{ ...answer, actor: 'unknown', targetKind: 'unknown' }]),
    ).arguments.f1,
    1,
  );
});

test('masked field experiment exposes identical evidence and only surviving generic or annotated links', async () => {
  const prompts = [];
  const report = await runSemanticLinkExperiment({
    experiment: 'argument-fields',
    graph,
    manifest: { tasks: [task] },
    configurations: [config],
    async generate(input) {
      const payload = JSON.parse(input.user);
      assert.deepEqual(Object.keys(payload), [
        'query',
        'sources',
        'links',
        'examples',
      ]);
      assert.ok(
        !input.user.includes(task.id) && !input.user.includes(task.family),
      );
      assert.ok(
        !input.user.includes('maskedSourcePairs') &&
          !input.user.includes('gold'),
      );
      assert.ok(!input.user.includes('remaining-neighbor-link'));
      prompts.push(payload);
      return { text: JSON.stringify(task.gold), usage: { inputTokens: 55 } };
    },
  });
  assert.equal(report.experiment, 'argument-fields');
  const { rows, summary, familySummary } = report.runs[0];
  assert.equal(
    new Set(rows.map(({ evidenceDigest }) => evidenceDigest)).size,
    1,
  );
  assert.ok(
    rows.every(
      ({ maskedLinkCount, exact, usage }) =>
        maskedLinkCount === 2 && exact && usage.inputTokens === 55,
    ),
  );
  assert.deepEqual(
    prompts.map(({ sources: packet }) => packet),
    [sources, sources, sources],
  );
  assert.deepEqual(prompts[0].links, []);
  assert.deepEqual(prompts[1].links, [
    { type: 'rejection', from: 'a', to: 'c', directed: true },
  ]);
  assert.equal(prompts[2].links[0].annotations[0].targetKind, 'premise');
  assert.deepEqual(rows[0].fineFieldCounts, {
    actor: 1,
    targetKind: 1,
    conditions: 1,
  });
  assert.equal(summary.graph_links.scores.arguments.f1, 1);
  assert.equal(familySummary[task.family].graph_text.exactRate, 1);
  assert.ok(!JSON.stringify(report).includes(answer.sourceQuote));
});

test('masked field gold cannot require an unmasked pair or an absent evidence source', async () => {
  const run = (overrides) =>
    runSemanticLinkExperiment({
      experiment: 'argument-fields',
      graph,
      manifest: { tasks: [{ ...task, ...overrides }] },
      configurations: [config],
    });
  await assert.rejects(
    run({ maskedSourcePairs: [['a', 'c']] }),
    /explicitly masked/,
  );
  await assert.rejects(
    run({ evidenceSourceIds: ['a', 'b'] }),
    /fixed evidence/,
  );
});
