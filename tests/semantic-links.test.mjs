import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { prepareSemanticLinkGold } from '../lib/semantic-link-evaluation.mjs';
import {
  indexSemanticLinks,
  planSemanticLinkArms,
} from '../lib/semantic-links.mjs';
import { runSemanticLinkExperiment } from '../scripts/semantic-link-experiment.mjs';

const fixture = JSON.parse(
  readFileSync(
    new URL('./fixtures/semantic-link-experiment.json', import.meta.url),
    'utf8',
  ),
);
const index = indexSemanticLinks(fixture);
const warehouseTask = fixture.tasks[0];
const [
  logistics,
  finance,
  condition,
  legal,
  topic,
  hidden,
  requirement,
  auditor,
  draft,
] = fixture.sentences.map(({ id }) => id);
const budget = { maxContextBytes: 12_000, maxSources: 8, maxSeeds: 1 };
const sourceIds = ({ sources }) => sources.map(({ id }) => id);

test('graph arms share source text and retain the semantic directions of reviewed links', () => {
  const plans = planSemanticLinkArms(index, warehouseTask, budget);

  assert.deepEqual(sourceIds(plans.text), [logistics]);
  assert.deepEqual(plans.graph_text.sources, plans.graph_links.sources);
  assert.deepEqual(
    new Set(sourceIds(plans.graph_links)),
    new Set([logistics, finance, condition, legal]),
  );
  assert.deepEqual(plans.graph_text.links, []);
  assert.deepEqual(plans.text.links, []);

  const links = new Map(
    plans.graph_links.links.map((link) => [link.type, link]),
  );
  assert.deepEqual(
    new Set(links.keys()),
    new Set(['contradiction', 'correction', 'rejection']),
  );

  const conflict = links.get('contradiction');
  assert.deepEqual(
    new Set([conflict.from, conflict.to]),
    new Set([logistics, finance]),
  );
  assert.equal(conflict.directed, false);

  for (const type of ['correction', 'rejection']) {
    const link = links.get(type);
    assert.equal(link.from, legal);
    assert.equal(link.to, logistics);
    assert.equal(link.directed, true);
    assert.ok(link.evidenceIds.includes(condition));
  }
  assert.equal(links.get('rejection').actor, 'Legal');

  for (const plan of Object.values(plans)) {
    assert.equal(
      plan.contextBytes,
      Buffer.byteLength(
        JSON.stringify({
          sources: plan.sources,
          links: plan.links,
        }),
      ),
    );
  }
});

test('topic links, malformed quotes and unresolved relationships do not expand the seed', () => {
  const { graph_links: plan } = planSemanticLinkArms(
    index,
    warehouseTask,
    budget,
  );
  for (const id of [topic, auditor, draft]) {
    assert.ok(warehouseTask.allowedSourceIds.includes(id));
    assert.ok(!sourceIds(plan).includes(id));
  }

  // Correcting only the code-point offset makes the otherwise eligible link traversable.
  const repaired = structuredClone(fixture);
  const badSpan = repaired.semantic_edges.find(
    ({ edge_id }) => edge_id === 'broken-source-offset',
  ).evidence[1];
  badSpan.start -= 1;
  badSpan.end -= 1;
  const { graph_links: repairedPlan } = planSemanticLinkArms(
    indexSemanticLinks(repaired),
    warehouseTask,
    budget,
  );
  assert.ok(repairedPlan.links.some(({ to }) => to === auditor));
  assert.ok(sourceIds(repairedPlan).includes(auditor));
});

test('an allowed endpoint does not make a hidden scope or linked proposition condition available', () => {
  const { graph_links: restricted } = planSemanticLinkArms(
    index,
    warehouseTask,
    budget,
  );
  assert.ok(warehouseTask.allowedSourceIds.includes(requirement));
  assert.ok(!sourceIds(restricted).includes(requirement));
  assert.ok(!sourceIds(restricted).includes(hidden));
  assert.ok(
    !restricted.links.some(
      ({ from, to, scopeIds }) =>
        from === requirement || to === requirement || scopeIds.includes(hidden),
    ),
  );

  const expandedTask = {
    ...warehouseTask,
    allowedSourceIds: [...warehouseTask.allowedSourceIds, hidden],
  };
  const { graph_links: expanded } = planSemanticLinkArms(
    index,
    expandedTask,
    budget,
  );
  assert.ok(sourceIds(expanded).includes(hidden));
  const scopeBoundLinks = expanded.links.filter(({ scopeIds }) =>
    scopeIds.includes(hidden),
  );
  assert.deepEqual(
    new Set(scopeBoundLinks.map(({ type }) => type)),
    new Set(['requirement', 'conditional_commitment']),
  );

  const noConditionTask = {
    ...warehouseTask,
    allowedSourceIds: warehouseTask.allowedSourceIds.filter(
      (id) => id !== condition,
    ),
  };
  const noConditionPlans = planSemanticLinkArms(index, noConditionTask, budget);
  for (const plan of Object.values(noConditionPlans)) {
    assert.deepEqual(sourceIds(plan), [logistics]);
    assert.deepEqual(plan.links, []);
  }

  assert.throws(
    () =>
      planSemanticLinkArms(
        index,
        {
          ...warehouseTask,
          rankedSourceIds: [logistics, hidden],
        },
        budget,
      ),
    /ranking must use allowed sources only/i,
  );
});

test('one byte or one source below the complete closure rejects the entire graph expansion', () => {
  const edge = fixture.semantic_edges.find(
    ({ edge_id }) => edge_id === 'warehouse-rebuttal',
  );
  const singleLinkIndex = indexSemanticLinks({
    sentences: fixture.sentences,
    semantic_edges: [edge],
    functions: [],
  });
  const plans = planSemanticLinkArms(singleLinkIndex, warehouseTask, budget);
  const closure = plans.graph_links;
  assert.equal(closure.links.length, 1);
  assert.deepEqual(
    new Set(sourceIds(closure)),
    new Set([logistics, condition, legal]),
  );

  const exactBudget = {
    ...budget,
    maxSources: closure.sources.length,
    maxContextBytes: closure.contextBytes,
  };
  const exact = planSemanticLinkArms(
    singleLinkIndex,
    warehouseTask,
    exactBudget,
  );
  assert.deepEqual(exact.graph_links, closure);
  assert.deepEqual(exact.graph_text.sources, closure.sources);

  for (const tightBudget of [
    { ...exactBudget, maxSources: exactBudget.maxSources - 1 },
    { ...exactBudget, maxContextBytes: exactBudget.maxContextBytes - 1 },
  ]) {
    const limited = planSemanticLinkArms(
      singleLinkIndex,
      warehouseTask,
      tightBudget,
    );
    for (const arm of Object.values(limited)) {
      assert.deepEqual(sourceIds(arm), [logistics]);
      assert.deepEqual(arm.links, []);
    }
  }
});

test('fixture examples and distinct task families have grounded gold records', () => {
  const examples = fixture.examples.map(({ sources, output }) =>
    prepareSemanticLinkGold(
      output,
      sources,
      sources.map(({ id }) => id),
    ),
  );
  assert.equal(examples[0].conflicts.length, 1);
  assert.equal(
    new Set(fixture.tasks.map(({ family }) => family)).size,
    fixture.tasks.length,
  );

  const sourceSets = fixture.tasks.map(
    (task) => planSemanticLinkArms(index, task, budget).graph_links.sources,
  );
  const gold = fixture.tasks.map((task, i) =>
    prepareSemanticLinkGold(task.gold, sourceSets[i], task.allowedSourceIds),
  );
  assert.equal(gold[0].conflicts.length, 1);
  assert.equal(gold[0].rebuttals.length, 1);
  assert.deepEqual(gold[1], { conflicts: [], rebuttals: [] });
});

test('the experiment sends paired source text and training examples while withholding test gold', async () => {
  const prompts = [];
  const report = await runSemanticLinkExperiment({
    graph: fixture,
    manifest: fixture,
    configurations: [
      {
        ...budget,
        model: 'synthetic-test',
        maxTokens: 200,
        timeoutMs: 10_000,
      },
    ],
    generate({ user }) {
      const prompt = JSON.parse(user);
      prompts.push(prompt);
      const canResolveWarehouse =
        prompt.query === warehouseTask.query &&
        prompt.sources.some(({ id }) => id === legal) &&
        prompt.sources.some(({ id }) => id === finance);
      return {
        text: JSON.stringify(
          canResolveWarehouse
            ? warehouseTask.gold
            : { conflicts: [], rebuttals: [] },
        ),
      };
    },
  });

  assert.equal(report.mode, 'run');
  assert.equal(prompts.length, 6);
  for (const prompt of prompts) {
    assert.deepEqual(Object.keys(prompt).sort(), [
      'examples',
      'links',
      'query',
      'sources',
    ]);
    assert.equal(prompt.examples.length, 1);
    assert.equal(prompt.examples[0].query, fixture.examples[0].query);
  }
  const warehousePrompts = prompts.filter(
    ({ query }) => query === warehouseTask.query,
  );
  const linkedPrompt = warehousePrompts.find(({ links }) => links.length);
  assert.ok(
    warehousePrompts.some(
      ({ sources, links }) =>
        !links.length &&
        JSON.stringify(sources) === JSON.stringify(linkedPrompt.sources),
    ),
  );

  const warehouseRows = report.runs[0].rows.filter(
    ({ taskId }) => taskId === warehouseTask.id,
  );
  assert.equal(
    warehouseRows.find(({ arm }) => arm === 'text').score.conflicts.fn,
    1,
  );
  assert.ok(warehouseRows.find(({ arm }) => arm === 'graph_text').exact);
  assert.ok(warehouseRows.find(({ arm }) => arm === 'graph_links').exact);
  const summary = report.runs[0].familySummary[warehouseTask.family];
  assert.ok(summary.text.evidenceRecall < 1);
  assert.equal(summary.graph_text.evidenceRecall, 1);
  assert.equal(summary.graph_links.evidenceRecall, 1);
  assert.equal(
    summary.graph_links.p95CompletedElapsedMs,
    summary.graph_links.p95ElapsedMs,
  );
});
