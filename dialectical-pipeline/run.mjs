import { runCli } from './cli.mjs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  auditDialecticalCandidateRecall,
  auditDialecticalClaims,
  buildDialecticalGraph,
} from './graph/dialectical-graph.mjs';
import {
  assertAssistanceFamily,
  evaluateDialecticalAssistance,
  prepareDialecticalBundles,
  preparationReplayInput,
  runDialecticalAssistance,
} from './pipeline.mjs';
import { renderDecisionBrief } from './rendering/decision-cards.mjs';
import {
  prepareNegotiationStudy,
  writeNegotiationStudy,
} from './study/negotiation-study.mjs';
import { trainSubgraphPolicy } from './selection/subgraph-selector.mjs';
import { createPlanCSelector } from './selection/plan-c-runtime.mjs';
import {
  prepareDownstreamUtility,
  trainUtilityReferences,
} from './selection/downstream-utility.mjs';
import {
  adapterSourceSha256,
  validateFrozenCandidates,
} from './selection/frozen-candidates.mjs';

const json = async (path) => JSON.parse(await readFile(path, 'utf8'));

export async function trainAssistanceSelector({
  policies,
  references,
  cases,
  familySplits,
  builder,
  embed,
  rerank,
  budgets,
  training,
  frozenCandidates,
  adapterSha256,
}) {
  const requested = policies.plan ?? (policies.weights ? 'A' : 'B');
  if (requested !== 'A')
    return {
      selector: { ...policies, plan: requested },
      policy: { requested, effective: requested },
    };

  const trainCases = cases.filter(
    ({ snapshot }) => familySplits[snapshot.familyId] === 'train',
  );
  const { bySnapshot, calibration } = trainUtilityReferences(
    references,
    trainCases.map(({ snapshot }) => snapshot),
  );
  const frozen = frozenCandidates
    ? validateFrozenCandidates(frozenCandidates, {
        cases,
        familySplits,
        builder,
        budgets,
        adapterSha256,
      })
    : null;
  if (
    frozen &&
    references &&
    references.frozenCandidatesSha256 !== frozenCandidates.digest
  )
    throw new Error(
      'Training references do not match the frozen candidate cache digest.',
    );
  if (frozen) {
    for (const [snapshotId, { candidateSha256 }] of bySnapshot) {
      if (
        !frozen.has(snapshotId) ||
        candidateSha256 !== frozen.get(snapshotId).candidateSha256
      )
        throw new Error(
          'Training references do not match a ready frozen candidate entry.',
        );
    }
  }
  const episodes = [];
  const evaluators = new Map();
  for (const { snapshot, query } of trainCases) {
    const reference = bySnapshot.get(snapshot.snapshotId);
    if (!reference) continue;
    assertAssistanceFamily(snapshot, familySplits, 'train');
    let prep, view, bundleIdByAlias;
    if (frozen) {
      ({ prep, view, bundleIdByAlias } = frozen.get(snapshot.snapshotId));
    } else {
      const graph = await buildDialecticalGraph({
        ...builder,
        snapshot,
        embed,
      });
      const candidates = await prepareDialecticalBundles(graph, {
        query,
        embed,
        rerank,
        budgets,
      });
      prep = preparationReplayInput(graph, candidates, budgets);
      ({ view, bundleIdByAlias } = candidates);
    }
    const evaluate = prepareDownstreamUtility({
      prep,
      view,
      bundleIdByAlias,
      reference,
      calibration,
    });
    if (!view.bundles.some(({ blockedReasons }) => !blockedReasons.length))
      continue;
    evaluators.set(snapshot.snapshotId, evaluate);
    episodes.push(view);
  }
  if (!episodes.length)
    return {
      selector: { ...policies, plan: 'B', weights: undefined },
      policy: {
        requested,
        effective: 'B',
        fallbackReason: 'no_independent_train_utility',
      },
    };
  const coefficients = training?.coefficients ?? policies.coefficients;
  const trainedPolicy = await trainSubgraphPolicy(episodes, {
    calibrateEmptyStop: true,
    ...training,
    coefficients,
    familySplits,
    evaluate: (terminal) => {
      const score = evaluators.get(terminal.snapshotId);
      if (!score)
        throw new Error(
          'A policy attempted to score an out-of-train snapshot.',
        );
      return score(terminal);
    },
  });
  return {
    selector: {
      ...policies,
      plan: 'A',
      weights: trainedPolicy.weights,
      coefficients,
      ...(trainedPolicy.deployment
        ? { emptyStopBias: trainedPolicy.deployment.emptyStopBias }
        : {}),
    },
    trainedPolicy,
    policy: {
      requested,
      effective: 'A',
      rewardSource: 'train-split-downstream-utility',
      calibration,
      scoredTrainSnapshots: episodes.length,
      ...(frozen ? { frozenCandidatesSha256: frozenCandidates.digest } : {}),
    },
  };
}

export async function main() {
  const { values } = parseArgs({
    options: {
      fixture: { type: 'boolean' },
      input: { type: 'string' },
      adapter: { type: 'string' },
      gold: { type: 'string' },
      'train-references': { type: 'string' },
      'frozen-candidates': { type: 'string' },
      'train-only': { type: 'boolean' },
      'output-dir': { type: 'string' },
      'study-public': { type: 'string' },
      'study-key': { type: 'string' },
      'require-audit': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(
      'node --import tsx dialectical-pipeline/run.mjs --fixture [--output-dir DIR] [--study-public DIR --study-key FILE]',
    );
    console.log(
      'node --import tsx dialectical-pipeline/run.mjs --input MANIFEST --adapter ADAPTER [--train-references TRAIN_GOLD --frozen-candidates CACHE_JSON] [--train-only | --gold EVALUATION [--require-audit]]',
    );
    return;
  }
  if (
    values.fixture
      ? values.input ||
        values.adapter ||
        values.gold ||
        values['train-references'] ||
        values['frozen-candidates']
      : !values.input || !values.adapter
  )
    throw new Error(
      'Use the synthetic fixture or a manifest and frozen model adapter.',
    );
  if (Boolean(values['study-public']) !== Boolean(values['study-key']))
    throw new Error('Study export needs both public and private destinations.');
  if (
    Boolean(values['train-references']) !== Boolean(values['frozen-candidates'])
  )
    throw new Error(
      'Plan A training requires paired --train-references and --frozen-candidates files.',
    );
  if (values['require-audit'] && (values.fixture || !values.gold))
    throw new Error(
      'A production recall gate requires an independent evaluation file.',
    );
  if (
    values['train-only'] &&
    (!values['train-references'] ||
      values.gold ||
      values['require-audit'] ||
      values['study-public'])
  )
    throw new Error(
      'Train-only mode requires frozen training inputs and forbids evaluation or study inputs.',
    );
  const fixture = values.fixture
    ? await import('./fixtures/dialectical-assistance.mjs')
    : null;
  const manifest = fixture
    ? fixture.dialecticalFixture()
    : await json(values.input);
  const adapter = fixture
    ? { generate: fixture.fixtureGenerate, embed: fixture.fixtureEmbed }
    : await import(pathToFileURL(resolve(values.adapter)).href);
  const { config, cases: manifestCases, familySplits } = manifest;
  const cases =
    values['train-only'] && Array.isArray(manifestCases)
      ? manifestCases.filter(
          ({ snapshot }) => familySplits?.[snapshot?.familyId] === 'train',
        )
      : manifestCases;
  if (
    !config?.budgets ||
    !Array.isArray(cases) ||
    !cases.length ||
    typeof adapter.generate !== 'function'
  )
    throw new Error(
      'A manifest needs cases, resource budgets and a generation adapter.',
    );
  const ids = new Set();
  for (const { snapshot } of cases) {
    assertAssistanceFamily(
      snapshot,
      familySplits,
      familySplits?.[snapshot.familyId],
    );
    if (ids.has(snapshot.snapshotId))
      throw new Error('Snapshot IDs must be unique in the run manifest.');
    ids.add(snapshot.snapshotId);
  }
  const {
    selector: policies = {},
    graph: graphOptions,
    chatbotBudgets,
    model,
    builderModel = model,
    chatbotModel = model,
  } = config;
  const builder = {
    generate: adapter.generate,
    model: builderModel,
    options: graphOptions,
  };
  if (values['train-references'] && policies.plan !== 'A')
    throw new Error('--train-references requires selector.plan A.');
  const fitting = await trainAssistanceSelector({
    policies,
    cases,
    familySplits,
    builder,
    embed: adapter.embed,
    rerank: adapter.rerank,
    budgets: config.budgets,
    training: config.training,
    references: values['train-references']
      ? await json(values['train-references'])
      : null,
    frozenCandidates: values['frozen-candidates']
      ? await json(values['frozen-candidates'])
      : null,
    adapterSha256: values['frozen-candidates']
      ? adapterSourceSha256(await readFile(resolve(values.adapter)))
      : undefined,
  });
  if (values['train-only']) {
    if (!fitting.trainedPolicy)
      throw new Error(
        'Train-only mode found no independently scored Plan A training snapshots.',
      );
    const report = {
      schemaVersion: 'plan-a-training-report-1',
      policy: fitting.policy,
      trainedPolicy: fitting.trainedPolicy,
      evaluationRuns: 0,
    };
    if (values['output-dir']) {
      await mkdir(values['output-dir'], { recursive: true });
      await writeFile(
        join(values['output-dir'], 'training-report.json'),
        JSON.stringify(report, null, 2) + '\n',
        { flag: 'wx' },
      );
    }
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  let selector = fitting.selector;
  if (selector.plan === 'C') {
    if (!policies.skill)
      throw new Error('Plan C requires a versioned selection skill file.');
    selector = await createPlanCSelector({
      policies,
      skill: await json(policies.skill),
      generate: adapter.generate,
      model: policies.model ?? chatbotModel,
    });
  }
  const target = config.evaluationSplit ?? 'test';
  if (!['dev', 'test'].includes(target))
    throw new Error('Evaluation must run on development or test families.');
  const runs = [];
  for (const row of cases.filter(
    ({ snapshot }) => familySplits[snapshot.familyId] === target,
  )) {
    const run = await runDialecticalAssistance({
      ...row,
      familySplits,
      split: target,
      builder,
      chatbot: {
        model: chatbotModel,
        generate: adapter.generate,
        budgets: chatbotBudgets,
        armBudgets: config.chatbotArmBudgets,
        allowSparse: config.allowSparseBaseline === true,
      },
      embed: adapter.embed,
      rerank: adapter.rerank,
      selector,
      budgets: config.budgets,
      rendering: {
        ...config.rendering,
        model: config.rendering?.model ?? chatbotModel,
        reviewModel:
          config.rendering?.reviewModel ??
          config.rendering?.model ??
          chatbotModel,
        generate: adapter.generate,
        review: adapter.reviewDecisionCards ?? adapter.generate,
      },
    });
    const { selection } = run;
    const selectionStatus = selection.selectionStatus ?? 'completed';
    const effectivePlan =
      selection.effectivePlan === undefined
        ? selection.plan
        : selection.effectivePlan;
    if (effectivePlan === null)
      run.arms.dialectical_assist.status = selectionStatus;
    runs.push({
      ...run,
      selectionStatus,
      effectivePlan,
      ...(selection.selectionFailureReason
        ? { selectionFailureReason: selection.selectionFailureReason }
        : {}),
      ...(selection.fallbackReason
        ? { fallbackReason: selection.fallbackReason }
        : {}),
    });
  }
  if (!runs.length)
    throw new Error('No case belongs to the requested evaluation split.');
  // Read held-out references only after all system outputs have been frozen.
  const gold = values.gold ? await json(values.gold) : {};
  const evaluations = runs.map((run) => {
    const { snapshotId, familyId } = run.graph.snapshot;
    const supplied = gold.bySnapshot?.[snapshotId];
    const pairs = fixture ? fixture.fixtureAttackPairs : supplied?.attackPairs;
    const recall = pairs
      ? auditDialecticalCandidateRecall(run.graph, pairs)
      : null;
    const source = fixture
      ? fixture.fixtureReference(run)
      : supplied?.reference;
    const {
      wordingStatus,
      independentReviewModel,
      independentReviewAdapter,
      synthesizedCardCount,
      fallbackCardIds,
    } = run.arms.dialectical_assist;
    return {
      snapshotId,
      familyId,
      recall,
      claimAudit: supplied?.claimAudit
        ? auditDialecticalClaims(run.graph, supplied.claimAudit)
        : null,
      conditions: evaluateDialecticalAssistance(run, source),
      selectionStatus: run.selectionStatus,
      effectivePlan: run.effectivePlan,
      ...(run.selectionFailureReason
        ? { selectionFailureReason: run.selectionFailureReason }
        : {}),
      ...(run.fallbackReason ? { fallbackReason: run.fallbackReason } : {}),
      wordingStatus,
      independentReviewModel: Boolean(independentReviewModel),
      independentReviewAdapter: Boolean(independentReviewAdapter),
      synthesizedCardCount: synthesizedCardCount ?? 0,
      fallbackCardIds: fallbackCardIds ?? [],
    };
  });
  const crossTurnTotal = evaluations.reduce(
    (sum, { recall }) => sum + (recall?.crossTurnTotal ?? 0),
    0,
  );
  const crossTurnFound = evaluations.reduce(
    (sum, { recall }) => sum + (recall?.crossTurnFound ?? 0),
    0,
  );
  const candidateGate = {
    crossTurnTotal,
    crossTurnFound,
    threshold: 0.85,
    recall: crossTurnTotal ? crossTurnFound / crossTurnTotal : null,
    passed: crossTurnTotal ? crossTurnFound / crossTurnTotal >= 0.85 : null,
  };
  if (
    values['require-audit'] &&
    (candidateGate.passed !== true ||
      evaluations.some(({ recall }) => recall === null))
  )
    throw new Error(
      'No complete independent candidate audit passed the 85% cross-turn recall gate.',
    );
  let studyDigest = null;
  if (values['study-public']) {
    const pack = prepareNegotiationStudy(
      runs.map(({ study }) => {
        if (!study)
          throw new Error(
            'Every study case needs de-identification and probe metadata.',
          );
        return study;
      }),
      { timeLimitMs: config.study?.timeLimitMs },
    );
    await writeNegotiationStudy(
      pack,
      values['study-public'],
      values['study-key'],
    );
    studyDigest = pack.publicPack.digest;
  }
  const report = {
    schemaVersion: 'dialectical-assistance-report-1',
    syntheticFixture: Boolean(fixture),
    studyDigest,
    candidateGate,
    evaluations,
    policy: fitting.policy,
    ...(fitting.trainedPolicy ? { trainedPolicy: fitting.trainedPolicy } : {}),
  };
  if (values['output-dir']) {
    await mkdir(values['output-dir'], { recursive: true });
    await writeFile(
      join(values['output-dir'], 'research-report.json'),
      JSON.stringify(report, null, 2) + '\n',
      { flag: 'wx' },
    );
    for (const [i, { study: _study, ...run }] of runs.entries()) {
      const brief = run.arms.dialectical_assist.brief;
      await writeFile(
        join(values['output-dir'], `comparison-snapshot-${i + 1}.json`),
        JSON.stringify(run, null, 2) + '\n',
        { flag: 'wx' },
      );
      for (const [format, extension] of [
        ['html', 'html'],
        ['markdown', 'md'],
      ]) {
        await writeFile(
          join(values['output-dir'], `brief-${i + 1}.${extension}`),
          renderDecisionBrief(brief, { format, sources: run.graph.documents }),
          { flag: 'wx' },
        );
      }
    }
  }
  console.log(JSON.stringify(report, null, 2));
}

await runCli(import.meta.url, main);
