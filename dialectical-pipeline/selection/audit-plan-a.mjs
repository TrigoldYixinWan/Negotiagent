import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { runCli } from '../cli.mjs';
import { validateDialecticalSnapshot } from '../graph/dialectical-graph.mjs';
import {
  downstreamUtilityScore,
  prepareDownstreamUtilityMetrics,
  trainUtilityReferences,
} from './downstream-utility.mjs';
import {
  inspectLinearPolicy,
  selectSubgraphs,
  SUBGRAPH_POLICY_VERSION,
  SUBGRAPH_POLICY_WEIGHT_COUNT,
  validateSubgraphControlView,
} from './subgraph-selector.mjs';
import { auditLocalDecisions } from './lofo-and-search-audit.mjs';

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function sortedJson(value) {
  if (Array.isArray(value)) return value.map(sortedJson);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortedJson(value[key])]),
  );
}

// Match the frozen candidate artifact's serialization without reading the source manifest.
function digest(value) {
  return createHash('sha256')
    .update(JSON.stringify(sortedJson(value)))
    .digest('hex');
}

const identityFields = [
  'caseId',
  'familyId',
  'snapshotId',
  'roleId',
  'asOfTurn',
  'sourceSha256',
];
const sameIdentity = (a, b) =>
  identityFields.every((field) => a?.[field] === b?.[field]);

function checkArtifacts(artifact, references, trainingReport, splitPlan) {
  check(
    splitPlan?.schemaVersion === 'negotiation-pilot-family-splits-1' &&
      splitPlan.planAFamilySplits,
    'Provide the explicit Plan A family split metadata.',
  );
  check(
    artifact?.schemaVersion === 'selection-frozen-candidates-1' &&
      artifact.split === 'train',
    'Audit accepts only train-frozen candidates.',
  );
  const { digest: expected, ...body } = artifact;
  check(
    typeof expected === 'string' && expected === digest(body),
    'Frozen candidate digest mismatch.',
  );
  const rows = Object.entries(artifact.bySnapshot ?? {});
  check(rows.length > 0, 'No train candidates to audit.');
  check(
    trainingReport?.schemaVersion === 'plan-a-training-report-1' &&
      trainingReport.evaluationRuns === 0 &&
      trainingReport.policy?.effective === 'A' &&
      trainingReport.policy.scoredTrainSnapshots === rows.length &&
      trainingReport.policy.frozenCandidatesSha256 === expected &&
      references?.frozenCandidatesSha256 === expected,
    'Training report and independent references must bind this train-only candidate digest.',
  );
  const { trainedPolicy } = trainingReport;
  check(
    trainedPolicy?.version === SUBGRAPH_POLICY_VERSION &&
      trainedPolicy.rewardSource === 'train-split-downstream-utility' &&
      Array.isArray(trainedPolicy.weights) &&
      trainedPolicy.weights.length === SUBGRAPH_POLICY_WEIGHT_COUNT &&
      trainedPolicy.weights.every(Number.isFinite),
    'Training report does not contain the fitted Plan A weights.',
  );
  const families = new Set(rows.map(([, { identity }]) => identity?.familyId));
  check(
    Array.isArray(trainedPolicy.trainingFamilyIds) &&
      trainedPolicy.trainingFamilyIds.length === families.size &&
      trainedPolicy.trainingFamilyIds.every((familyId) =>
        families.has(familyId),
      ) &&
      new Set(trainedPolicy.trainingFamilyIds).size === families.size,
    'The fitted family IDs do not match the frozen train cases.',
  );
  const configurationSha256 = digest(artifact.configuration);
  for (const [snapshotId, row] of rows) {
    const {
      identity,
      status,
      candidateSha256,
      view,
      prep,
      graph,
      ...remaining
    } = row;
    check(
      identity?.snapshotId === snapshotId &&
        splitPlan.planAFamilySplits[identity.familyId] === 'train',
      'A candidate entry is outside the declared train families.',
    );
    check(
      status === 'ready' &&
        validateDialecticalSnapshot(graph) &&
        sameIdentity(identity, graph.snapshot) &&
        sameIdentity(identity, prep) &&
        remaining.configurationSha256 === configurationSha256 &&
        candidateSha256 ===
          digest({ identity, status, view, prep, graph, ...remaining }),
      'A train candidate entry has a changed identity or digest.',
    );
    validateSubgraphControlView(view);
    check(
      view.snapshotId === snapshotId &&
        view.familyId === identity.familyId &&
        view.asOfTurn === identity.asOfTurn &&
        digest(prep.sources) === digest(graph.documents) &&
        digest(prep.budgets) === digest(artifact.configuration.budgets),
      'The train view or preparation does not match the frozen sources and budget.',
    );
    const ref = references.bySnapshot?.[snapshotId];
    check(
      ref?.candidateSha256 === candidateSha256 &&
        ref.sourceSha256 === identity.sourceSha256,
      'A train reference does not match the frozen candidate or source digest.',
    );
  }
  const { bySnapshot, calibration } = trainUtilityReferences(
    references,
    rows.map(([, { identity }]) => identity),
  );
  check(
    bySnapshot.size === rows.length &&
      digest(calibration) === digest(trainingReport.policy.calibration),
    'Train reference coverage or calibration differs from the fitted report.',
  );
  const emptyStopBias = trainedPolicy.deployment?.emptyStopBias ?? 0;
  check(
    Number.isFinite(emptyStopBias),
    'Deployment emptyStopBias must be finite.',
  );
  return {
    rows,
    bySnapshot,
    calibration,
    weights: trainedPolicy.weights,
    emptyStopBias,
  };
}

const asActions = (result) =>
  result.trace.map(({ action, bundleId }) => ({
    action,
    ...(bundleId ? { bundleId } : {}),
  }));
const stop = { action: 'STOP' };

function scoreResult(evaluate, snapshotId, bundleIds) {
  const metrics = evaluate({ snapshotId, bundleIds });
  return {
    ...metrics,
    reward: downstreamUtilityScore(metrics),
  };
}

function decisionsWithDeltas(decisions) {
  return decisions.map(({ actions, chosenIndex }, index) => {
    const stopAction = actions.find(({ action }) => action === 'STOP');
    check(stopAction, 'Every inspected Plan A decision must permit STOP.');
    return {
      step: index + 1,
      chosenIndex,
      actions: actions.map((option) => ({
        ...option,
        logitDeltaVsStop: option.logit - stopAction.logit,
        probabilityDeltaVsStop: option.probability - stopAction.probability,
      })),
    };
  });
}

function inspectPath(view, weights, actions, emptyStopBias) {
  const replay = inspectLinearPolicy(view, { weights, actions, emptyStopBias });
  return decisionsWithDeltas(replay.decisions);
}

function describeTrajectory(
  result,
  view,
  evaluate,
  weights,
  emptyStopBias = 0,
) {
  const actions = asActions(result);
  return {
    bundleIds: result.bundleIds,
    stopReason: result.stopReason,
    trace: result.trace,
    structuralUtility: result.utility,
    downstream: scoreResult(evaluate, view.snapshotId, result.bundleIds),
    decisionsBefore: inspectPath(view, undefined, actions),
    decisionsAfter: inspectPath(view, weights, actions, emptyStopBias),
  };
}

const admitted = (row) =>
  !row.blockedReasons.length &&
  row.sourceIds.length > 0 &&
  row.documentIds.length > 0 &&
  row.textBytes >= 2;

function reachableSingleBundles(view, evaluate, weights) {
  const byId = new Map(
    view.bundles.filter(admitted).map((row) => [row.id, row]),
  );
  const seeds = view.seedIds.filter((id) => byId.has(id)).sort();
  const paths = new Map(seeds.map((id) => [id, []]));
  const queue = [...seeds];
  for (const id of queue) {
    const path = paths.get(id);
    if (path.length >= view.budgets.maxExpansions) continue;
    const neighbors = byId
      .get(id)
      .neighbors.map(({ id: peer }) => peer)
      .sort();
    for (const peer of neighbors) {
      if (!byId.has(peer) || paths.has(peer)) continue;
      paths.set(peer, [...path, { action: 'EXPAND', bundleId: id }]);
      queue.push(peer);
    }
  }
  const feasible = queue.filter((id) => {
    const row = byId.get(id);
    return (
      view.budgets.maxCards >= 1 &&
      row.sourceIds.length <= view.budgets.maxSources &&
      row.textBytes + 2 <= view.budgets.maxBriefBytes
    );
  });
  const ranked = feasible
    .map((id) => ({
      id,
      expansions: paths.get(id).length,
      downstream: scoreResult(evaluate, view.snapshotId, [id]),
    }))
    .sort(
      (a, b) =>
        b.downstream.reward - a.downstream.reward ||
        a.expansions - b.expansions ||
        a.id.localeCompare(b.id),
    );
  const first = ranked[0];
  const best = first
    ? inspectLinearPolicy(view, {
        weights,
        actions: [
          ...paths.get(first.id),
          { action: 'SELECT', bundleId: first.id },
          stop,
        ],
      })
    : null;
  return {
    admitted: byId.size,
    reachable: paths.size,
    feasible: ranked.length,
    options: ranked,
    best,
  };
}

function randomGenerator(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function quantile(ordered, q) {
  const index = (ordered.length - 1) * q;
  const lower = Math.floor(index);
  return (
    ordered[lower] +
    (ordered[Math.ceil(index)] - ordered[lower]) * (index - lower)
  );
}

function samplePolicy(
  view,
  policyWeights,
  evaluate,
  samples,
  seed,
  fittedWeights,
) {
  const random = randomGenerator(seed);
  const scores = [];
  let empty = 0;
  let immediateStop = 0;
  let best;
  let bestReward = -Infinity;
  let bestIndex = -1;
  for (let i = 0; i < samples; i++) {
    const sampled = inspectLinearPolicy(view, {
      weights: policyWeights,
      random,
    });
    const { reward } = scoreResult(
      evaluate,
      view.snapshotId,
      sampled.bundleIds,
    );
    scores.push(reward);
    if (!sampled.bundleIds.length) empty++;
    if (sampled.trace[0]?.action === 'STOP') immediateStop++;
    if (reward > bestReward) {
      bestReward = reward;
      bestIndex = i;
      best = sampled;
    }
  }
  scores.sort((a, b) => a - b);
  return {
    count: samples,
    seed,
    empty,
    pEmpty: empty / samples,
    immediateStop,
    pImmediateStop: immediateStop / samples,
    mean: scores.reduce((sum, score) => sum + score, 0) / samples,
    quantiles: Object.fromEntries(
      [0, 0.05, 0.25, 0.5, 0.75, 0.95, 1].map((q) => [q, quantile(scores, q)]),
    ),
    bestSampleIndex: bestIndex,
    best: describeTrajectory(best, view, evaluate, fittedWeights),
  };
}

export async function auditPlanA({
  artifact,
  references,
  trainingReport,
  splitPlan,
  samples = 512,
  seed = 117,
}) {
  check(
    Number.isSafeInteger(samples) &&
      samples > 0 &&
      samples <= 10_000 &&
      Number.isSafeInteger(seed) &&
      seed >= 0 &&
      seed <= 0xffffffff,
    'Provide 1–10,000 samples and an unsigned 32-bit seed.',
  );
  const { rows, bySnapshot, calibration, weights, emptyStopBias } =
    checkArtifacts(artifact, references, trainingReport, splitPlan);
  const cases = [];
  for (const [index, [snapshotId, row]] of rows.entries()) {
    const { identity, prep, view, bundleIdByAlias } = row;
    const evaluate = prepareDownstreamUtilityMetrics({
      prep,
      view,
      bundleIdByAlias,
      reference: bySnapshot.get(snapshotId),
      calibration,
    });
    const describe = (result) =>
      describeTrajectory(result, view, evaluate, weights);
    const before = inspectLinearPolicy(view);
    const afterRaw = inspectLinearPolicy(view, { weights });
    const after =
      emptyStopBias !== 0
        ? inspectLinearPolicy(view, { weights, emptyStopBias })
        : afterRaw;
    const afterBeam = selectSubgraphs(view, {
      plan: 'A',
      weights,
      emptyStopBias,
      decoding: 'beam',
      beamWidth: 4,
    });
    const localDecisionAudit = await auditLocalDecisions(
      view,
      (terminal) => downstreamUtilityScore(evaluate(terminal)),
      { weights, emptyStopBias },
    );
    const sampleSeed = (seed + index) >>> 0;
    const { best, ...singleBundleSearch } = reachableSingleBundles(
      view,
      evaluate,
      weights,
    );
    cases.push({
      caseId: identity.caseId,
      familyId: identity.familyId,
      snapshotId,
      sourceSha256: identity.sourceSha256,
      candidateSha256: row.candidateSha256,
      singleBundleSearch,
      stop: describe(inspectLinearPolicy(view, { weights, actions: [stop] })),
      bestReachableSingle: best ? describe(best) : null,
      planB: describe(selectSubgraphs(view, { plan: 'B' })),
      deployedBefore: describe(before),
      deployedAfterRaw: describe(afterRaw),
      deployedAfter: describeTrajectory(
        after,
        view,
        evaluate,
        weights,
        emptyStopBias,
      ),
      deployedAfterBeam: describeTrajectory(
        afterBeam,
        view,
        evaluate,
        weights,
        emptyStopBias,
      ),
      localDecisionAudit,
      sampledBefore: samplePolicy(
        view,
        undefined,
        evaluate,
        samples,
        sampleSeed,
        weights,
      ),
      sampledAfter: samplePolicy(
        view,
        weights,
        evaluate,
        samples,
        sampleSeed,
        weights,
      ),
    });
  }
  return {
    schemaVersion: 'plan-a-train-policy-audit-1',
    split: 'train',
    frozenCandidatesSha256: artifact.digest,
    trainReferenceContentSha256: digest(references),
    trainingReportContentSha256: digest(trainingReport),
    calibration,
    seed,
    samplesPerCaseAndWeights: samples,
    fittedWeights: weights,
    emptyStopBias,
    cases,
  };
}

const fixed = (number) => number.toFixed(6);
const actionName = ({ action, bundleId }) =>
  bundleId ? `${action} ${bundleId}` : action;

export function renderPlanAAudit(report) {
  const output = [
    '# Plan A Training Split Policy Diagnostics',
    'This report uses frozen training-split candidates and independent downstream references. Total utility equals 1.5 * budget hotspot F1 + effective response - budget-calibrated overhead. Each case and weight vector is sampled with a fixed seed; sampled-best reflects actual drawn trajectories under uncalibrated deployment logits.',
    `Post-training greedy deployment applies the empty-brief STOP bias recorded in the training report (${fixed(report.emptyStopBias)}, defaulting to 0 when unset).`,
    `Samples per case/weight vector: ${report.samplesPerCaseAndWeights}. Base seed: ${report.seed}. The JSON report records per-step legal actions, raw logits, softmax probabilities, and deltas vs. STOP for every trajectory.`,
  ];
  for (const item of report.cases) {
    output.push(
      `## ${item.caseId}`,
      `Admitted ${item.singleBundleSearch.admitted} candidate bundles (${item.singleBundleSearch.reachable} reachable within expansion budget, ${item.singleBundleSearch.feasible} individually feasible).`,
    );
    const rows = [
      ['Immediate STOP', item.stop],
      ['Best Reachable Single', item.bestReachableSingle],
      ['Plan B', item.planB],
      ['Pre-Train Deploy', item.deployedBefore],
      ...(report.emptyStopBias
        ? [['Post-Train Raw Deploy', item.deployedAfterRaw]]
        : []),
      ['Post-Train Deploy', item.deployedAfter],
      ['Post-Train Beam-4 Deploy', item.deployedAfterBeam],
      ['Pre-Train Sample Best', item.sampledBefore.best],
      ['Post-Train Sample Best', item.sampledAfter.best],
    ];
    output.push(
      [
        '| Policy or Diagnostic | Selected Bundles | Hotspot F1 | Effective Response | Calibrated Overhead | Reward |',
        '| --- | --- | ---: | ---: | ---: | ---: |',
        ...rows.map(([label, row]) => {
          if (!row) return `| ${label} | No feasible bundle | — | — | — | — |`;
          const {
            hotspotCoverage,
            effectiveResponse,
            cognitiveOverhead,
            reward,
          } = row.downstream;
          return `| ${label} | ${row.bundleIds.join(', ') || 'empty'} | ${fixed(hotspotCoverage)} | ${fixed(effectiveResponse)} | ${fixed(cognitiveOverhead)} | ${fixed(reward)} |`;
        }),
      ].join('\n'),
    );
    output.push(
      [
        '| Sampling Weights | Empty Brief Prob | Step-1 STOP Prob Est | Mean Reward | P05 | P50 | P95 |',
        '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
        ...[
          ['Pre-Train', item.sampledBefore],
          ['Post-Train', item.sampledAfter],
        ].map(
          ([label, sampled]) =>
            `| ${label} | ${fixed(sampled.pEmpty)} | ${fixed(sampled.pImmediateStop)} | ${fixed(sampled.mean)} | ${fixed(sampled.quantiles[0.05])} | ${fixed(sampled.quantiles[0.5])} | ${fixed(sampled.quantiles[0.95])} |`,
        ),
      ].join('\n'),
    );
    output.push(
      [
        '| Diagnostic Trace | Step | Action | Init Logit | Init vs STOP | Fitted Logit | Fitted vs STOP | Fitted Prob |',
        '| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |',
        ...[
          ['Immediate STOP', item.stop],
          ['Best Reachable Single', item.bestReachableSingle],
          ['Plan B', item.planB],
          ['Post-Train Sample Best', item.sampledAfter.best],
        ].flatMap(([label, row]) => {
          if (!row) return [`| ${label} | — | No feasible bundle | — | — | — | — | — |`];
          return row.decisionsAfter.map(
            ({ step, actions, chosenIndex }, index) => {
              const fitted = actions[chosenIndex];
              const initial = row.decisionsBefore[index].actions[chosenIndex];
              return `| ${label} | ${step} | ${actionName(fitted)} | ${fixed(initial.logit)} | ${fixed(initial.logitDeltaVsStop)} | ${fixed(fitted.logit)} | ${fixed(fitted.logitDeltaVsStop)} | ${fixed(fitted.probability)} |`;
            },
          );
        }),
      ].join('\n'),
    );
    output.push(
      [
        '| Deploy Trace | Step | Greedy Action | STOP Logit | STOP Prob | Best Non-STOP | Non-STOP Logit | Delta vs STOP |',
        '| --- | ---: | --- | ---: | ---: | --- | ---: | ---: |',
        ...[
          ['Pre-Train', item.deployedBefore.decisionsBefore],
          ...(report.emptyStopBias
            ? [['Post-Train Raw', item.deployedAfterRaw.decisionsAfter]]
            : []),
          ['Post-Train Deploy', item.deployedAfter.decisionsAfter],
        ].flatMap(([label, decisions]) =>
          decisions.map(({ step, actions, chosenIndex }) => {
            const stopChoice = actions.find(({ action }) => action === 'STOP');
            const alternative = actions
              .filter(({ action }) => action !== 'STOP')
              .sort((a, b) => b.logit - a.logit)[0];
            return `| ${label} | ${step} | ${actionName(actions[chosenIndex])} | ${fixed(stopChoice.logit)} | ${fixed(stopChoice.probability)} | ${alternative ? actionName(alternative) : 'none'} | ${alternative ? fixed(alternative.logit) : '—'} | ${alternative ? fixed(alternative.logitDeltaVsStop) : '—'} |`;
          }),
        ),
      ].join('\n'),
    );
    if (item.localDecisionAudit) {
      output.push(
        `Local Decision Error Audit (${item.localDecisionAudit.searchBounds.evalCount} unique evals, total regret ${fixed(item.localDecisionAudit.totalRegret)}):\n\n` +
          [
            '| Step | Chosen | Q(chosen) | Optimal | Q*(optimal) | Local Regret | Error Type |',
            '| ---: | --- | ---: | --- | ---: | ---: | --- |',
            ...item.localDecisionAudit.stepAudits.map(
              (row) =>
                `| ${row.step} | ${row.chosenAction} | ${fixed(row.chosenQ)} | ${row.bestAction} | ${fixed(row.bestQ)} | ${fixed(row.regret)} | ${row.errorType ?? 'optimal'} |`,
            ),
          ].join('\n'),
      );
    }
  }
  return `${output.join('\n\n')}\n`;
}

const loadJson = async (file) =>
  JSON.parse(await readFile(resolve(file), 'utf8'));

export async function main() {
  const { values } = parseArgs({
    options: {
      'frozen-candidates': { type: 'string' },
      'train-references': { type: 'string' },
      'training-report': { type: 'string' },
      splits: { type: 'string' },
      'out-dir': { type: 'string' },
      samples: { type: 'string' },
      seed: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(
      'node --import tsx dialectical-pipeline/selection/audit-plan-a.mjs --frozen-candidates CACHE --train-references REFERENCES --training-report REPORT --splits SPLITS --out-dir OUTPUT [--samples 512] [--seed 117]',
    );
    return;
  }
  check(
    [
      'frozen-candidates',
      'train-references',
      'training-report',
      'splits',
      'out-dir',
    ].every((name) => values[name]?.trim()),
    'Provide --frozen-candidates, --train-references, --training-report, --splits, and --out-dir.',
  );
  const [artifact, references, trainingReport, splitPlan] = await Promise.all(
    ['frozen-candidates', 'train-references', 'training-report', 'splits'].map(
      (name) => loadJson(values[name]),
    ),
  );
  const report = await auditPlanA({
    artifact,
    references,
    trainingReport,
    splitPlan,
    samples: Number(values.samples ?? 512),
    seed: Number(values.seed ?? 117),
  });
  const dir = resolve(values['out-dir']);
  await mkdir(dir, { recursive: true });
  await Promise.all([
    writeFile(
      join(dir, 'plan-a-audit.json'),
      `${JSON.stringify(report, null, 2)}\n`,
      { flag: 'wx' },
    ),
    writeFile(join(dir, 'plan-a-audit.md'), renderPlanAAudit(report), {
      flag: 'wx',
    }),
  ]);
  console.log(
    JSON.stringify({
      outputDirectory: dir,
      cases: report.cases.length,
      samplesPerCaseAndWeights: report.samplesPerCaseAndWeights,
    }),
  );
}

await runCli(import.meta.url, main);
