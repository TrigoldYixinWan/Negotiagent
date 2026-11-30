import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { runCli } from '../cli.mjs';
import { buildDialecticalGraph } from '../graph/dialectical-graph.mjs';
import {
  assertAssistanceFamily,
  prepareDialecticalBundles,
  preparationReplayInput,
} from '../pipeline.mjs';
import {
  downstreamUtilityScore,
  prepareDownstreamUtilityMetrics,
  selectionUtilityReferences,
} from './downstream-utility.mjs';
import {
  alignSelectionTopics,
  selectionGeneration,
  selectionModelAdapter,
} from './plan-c-runtime.mjs';
import { evolveSubgraphSelectionSkills } from './skill-evolution.ts';

const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));
const utility = downstreamUtilityScore;

export async function main() {
  const { values } = parseArgs({
    options: {
      input: { type: 'string' },
      adapter: { type: 'string' },
      'train-references': { type: 'string' },
      'dev-references': { type: 'string' },
      output: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const usage =
    'Usage: node --import tsx dialectical-pipeline/selection/evolve-selection-skill.mjs --input MANIFEST --adapter ADAPTER --train-references TRAIN --dev-references DEV --output SKILL_JSON';
  if (values.help) {
    console.log(usage);
    return;
  }
  if (
    ['input', 'adapter', 'train-references', 'dev-references', 'output'].some(
      (key) => !values[key],
    )
  )
    throw new Error(usage);
  const [{ config, cases, familySplits }, trainArtifact, devArtifact, adapter] =
    await Promise.all([
      readJson(values.input),
      readJson(values['train-references']),
      readJson(values['dev-references']),
      import(pathToFileURL(resolve(values.adapter)).href),
    ]);
  if (
    !config?.budgets ||
    !Array.isArray(cases) ||
    !cases.length ||
    typeof adapter.generate !== 'function'
  )
    throw new Error(
      'Skill evolution needs a research manifest, budgets, and frozen generation adapter.',
    );
  const snapshotIds = new Set();
  for (const { snapshot } of cases) {
    assertAssistanceFamily(
      snapshot,
      familySplits,
      familySplits?.[snapshot.familyId],
    );
    if (snapshotIds.has(snapshot.snapshotId))
      throw new Error('Snapshot IDs must be unique in the research manifest.');
    snapshotIds.add(snapshot.snapshotId);
  }
  const partitions = ['train', 'dev'].map((split) => {
    const rows = cases.filter(
      ({ snapshot }) => familySplits[snapshot.familyId] === split,
    );
    const artifact = split === 'train' ? trainArtifact : devArtifact;
    const references = selectionUtilityReferences(
      artifact,
      rows.map(({ snapshot }) => snapshot),
      split,
    );
    if (!references.bySnapshot.size)
      throw new Error(
        `Skill evolution needs independent ${split} downstream references.`,
      );
    return { rows, ...references };
  });
  const policies = config.selector ?? {};
  const generation = selectionGeneration(policies);
  const model = policies.model ?? config.chatbotModel ?? config.model;
  const evolution = config.skillEvolution ?? {};
  const builder = {
    model: config.builderModel ?? config.model,
    options: config.graph,
    generate: adapter.generate,
    embed: adapter.embed,
  };
  const evaluations = new Map();
  const episodes = [];
  for (const { rows, bySnapshot, calibration } of partitions) {
    const partition = [];
    for (const { snapshot, query, selectionTopics } of rows) {
      const reference = bySnapshot.get(snapshot.snapshotId);
      if (!reference) continue;
      const graph = await buildDialecticalGraph({ ...builder, snapshot });
      const { view, bundleIdByAlias, topicIdByAlias, ...candidates } =
        await prepareDialecticalBundles(graph, {
          query,
          embed: adapter.embed,
          rerank: adapter.rerank,
          budgets: config.budgets,
        });
      const topicSummaries = alignSelectionTopics(
        topicIdByAlias,
        selectionTopics,
      );
      const prep = preparationReplayInput(graph, candidates, config.budgets);
      evaluations.set(
        snapshot.snapshotId,
        prepareDownstreamUtilityMetrics({
          prep,
          view,
          bundleIdByAlias,
          reference,
          calibration,
        }),
      );
      partition.push({ view, topicSummaries });
    }
    episodes.push(partition);
  }
  const initialPath = evolution.initialSkill ?? policies.skill;
  const [reflectionCases, validationCases] = episodes;
  const frontier = await evolveSubgraphSelectionSkills({
    reflectionCases,
    validationCases,
    familySplits,
    model: selectionModelAdapter({
      generate: adapter.generate,
      model,
      generation,
    }),
    reflector: selectionModelAdapter({
      generate: adapter.generate,
      model: evolution.reflectorModel ?? model,
      generation,
    }),
    generation,
    iterations: evolution.iterations ?? 3,
    ...(initialPath ? { initialSkill: await readJson(initialPath) } : {}),
    evaluate: (terminal) => {
      const evaluate =
        Object.hasOwn(familySplits, terminal.familyId) &&
        ['train', 'dev'].includes(familySplits[terminal.familyId]) &&
        evaluations.get(terminal.snapshotId);
      if (!evaluate)
        throw new Error(
          'Skill evolution cannot score a snapshot outside train and dev.',
        );
      return evaluate(terminal);
    },
  });
  const [selected] = [...frontier.archive].sort(
    (left, right) =>
      utility(right.validationScores) - utility(left.validationScores) ||
      left.skill.id.localeCompare(right.skill.id),
  );
  await writeFile(
    values.output,
    JSON.stringify(selected.skill, null, 2) + '\n',
    { flag: 'wx' },
  );
  console.log(
    JSON.stringify(
      {
        ...frontier,
        selectedSkillId: selected.skill.id,
        output: values.output,
      },
      null,
      2,
    ),
  );
}

await runCli(import.meta.url, main);
