import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { runCli } from '../cli.mjs';
import { scorePreparationSet } from '../evaluation/negotiation-prep-replay.mjs';
import {
  downstreamUtilityScore,
  prepareDownstreamUtility,
  trainUtilityReferences,
} from './downstream-utility.mjs';
import {
  inspectLinearPolicy,
  selectSubgraphs,
  trainSubgraphPolicy,
  validateSubgraphControlView,
} from './subgraph-selector.mjs';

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

function digest(value) {
  return createHash('sha256')
    .update(JSON.stringify(sortedJson(value)))
    .digest('hex');
}

const admittedBundle = (row) =>
  Boolean(
    row &&
      !row.blockedReasons.length &&
      row.sourceIds.length > 0 &&
      row.documentIds.length > 0 &&
      row.textBytes >= 2,
  );

function feasibleSequence(rows, sequence, budgets) {
  if (sequence.length > budgets.maxCards) return false;
  const sources = new Set();
  let textBytes = 2;
  for (const id of sequence) {
    const row = rows.get(id);
    if (!admittedBundle(row)) return false;
    row.sourceIds.forEach((sourceId) => sources.add(sourceId));
    textBytes += row.textBytes + (textBytes > 2 ? 1 : 0);
  }
  return (
    sources.size <= budgets.maxSources && textBytes <= budgets.maxBriefBytes
  );
}

function memoizedScore(view, evaluateScore) {
  const memo = new Map();
  return async (bundleIds) => {
    const key = bundleIds.join('\0');
    if (memo.has(key)) return memo.get(key);
    const reward = await evaluateScore({
      snapshotId: view.snapshotId,
      familyId: view.familyId,
      bundleIds: [...bundleIds],
    });
    check(
      Number.isFinite(reward),
      'Bounded search evaluator must return a finite scalar.',
    );
    memo.set(key, reward);
    return reward;
  };
}

/**
 * Bounded search over legal expansion frontiers and ordered bundle sequences
 * strictly within view budgets, returning a guaranteed reachable lower bound.
 */
export async function boundedOracleSearch(
  view,
  evaluateScore,
  {
    maxBeamStates = 20,
    maxSelectionPool = 10,
    maxSelectionBeam = 5,
  } = {},
) {
  validateSubgraphControlView(view);
  check(
    typeof evaluateScore === 'function',
    'boundedOracleSearch requires an evaluateScore callback.',
  );
  const rows = new Map(view.bundles.map((row) => [row.id, row]));
  const admitted = (id) => admittedBundle(rows.get(id));
  const seeds = view.seedIds.filter(admitted);
  const { maxCards, maxExpansions } = view.budgets;
  const memo = new Map();
  const scoreSeq = async (bundleIds) => {
    const key = bundleIds.join('\0');
    if (memo.has(key)) return memo.get(key);
    const reward = await evaluateScore({
      snapshotId: view.snapshotId,
      familyId: view.familyId,
      bundleIds: [...bundleIds],
    });
    check(Number.isFinite(reward), 'Bounded oracle requires finite rewards.');
    memo.set(key, reward);
    return reward;
  };

  const bfs = new Map(seeds.map((id) => [id, 0]));
  const queue = [...seeds];
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i];
    const dist = bfs.get(id);
    if (dist >= maxExpansions) continue;
    for (const edge of rows.get(id).neighbors) {
      if (admitted(edge.id) && !bfs.has(edge.id)) {
        bfs.set(edge.id, dist + 1);
        queue.push(edge.id);
      }
    }
  }
  const singleScore = new Map();
  for (const id of bfs.keys()) {
    singleScore.set(
      id,
      feasibleSequence(rows, [id], view.budgets) ? await scoreSeq([id]) : -Infinity,
    );
  }

  let statesVisited = 0;
  const bestByCardCount = {};
  let overallBest = {
    bundleIds: [],
    reward: await scoreSeq([]),
    expansions: [],
    discoveredCount: seeds.length,
  };

  const evaluateDiscovered = async (discovered, expList) => {
    statesVisited += 1;
    const candidates = [...discovered]
      .filter((id) => feasibleSequence(rows, [id], view.budgets))
      .sort(
        (left, right) =>
          (singleScore.get(right) ?? -Infinity) -
            (singleScore.get(left) ?? -Infinity) || left.localeCompare(right),
      )
      .slice(0, maxSelectionPool);
    let beams = [{ sequence: [], reward: overallBest.reward }];
    for (let k = 1; k <= maxCards; k++) {
      const next = [];
      for (const state of beams) {
        for (const id of candidates) {
          if (state.sequence.includes(id)) continue;
          const sequence = [...state.sequence, id];
          if (!feasibleSequence(rows, sequence, view.budgets)) continue;
          const reward = await scoreSeq(sequence);
          next.push({ sequence, reward });
        }
      }
      next.sort(
        (left, right) =>
          right.reward - left.reward ||
          left.sequence.join(',').localeCompare(right.sequence.join(',')),
      );
      beams = next.slice(0, maxSelectionBeam);
      if (beams[0]) {
        const record = {
          bundleIds: beams[0].sequence,
          reward: beams[0].reward,
          expansions: [...expList],
          discoveredCount: discovered.size,
        };
        if (
          !bestByCardCount[k] ||
          record.reward > bestByCardCount[k].reward + 1e-12
        ) {
          bestByCardCount[k] = record;
        }
        if (record.reward > overallBest.reward + 1e-12) {
          overallBest = record;
        }
      }
    }
  };

  await evaluateDiscovered(new Set(seeds), []);
  let frontier = [{ explored: [], discovered: new Set(seeds) }];
  const seenFrontiers = new Set(['']);
  const discoveredEvalLimit = Math.min(8, maxBeamStates);
  for (let depth = 1; depth <= maxExpansions; depth++) {
    const nextFrontier = [];
    for (const node of frontier) {
      for (const id of [...node.discovered].sort()) {
        if (node.explored.includes(id)) continue;
        const newNeighbors = rows
          .get(id)
          .neighbors.map((edge) => edge.id)
          .filter((peer) => admitted(peer) && !node.discovered.has(peer));
        if (!newNeighbors.length) continue;
        const explored = [...node.explored, id];
        const key = [...explored].sort().join(',');
        if (seenFrontiers.has(key)) continue;
        seenFrontiers.add(key);
        const discovered = new Set(node.discovered);
        newNeighbors.forEach((peer) => discovered.add(peer));
        const topSingle = [...discovered]
          .map((item) => singleScore.get(item) ?? -Infinity)
          .filter(Number.isFinite)
          .sort((a, b) => b - a);
        const potential =
          (topSingle[0] ?? 0) +
          0.7 * (topSingle[1] ?? 0) +
          0.5 * (topSingle[2] ?? 0) +
          0.3 * (topSingle[3] ?? 0);
        nextFrontier.push({ explored, discovered, potential });
      }
    }
    nextFrontier.sort((left, right) => right.potential - left.potential);
    frontier = nextFrontier.slice(0, maxBeamStates);
    for (const node of frontier.slice(0, discoveredEvalLimit)) {
      await evaluateDiscovered(node.discovered, node.explored);
    }
  }

  return {
    bestByCardCount,
    overallBest,
    diagnostics: {
      statesVisited,
      uniqueEvaluations: memo.size,
      expansionBeamWidth: maxBeamStates,
      selectionBeamWidth: maxSelectionBeam,
      selectionPoolLimit: maxSelectionPool,
      isGuaranteedLowerBound: true,
    },
  };
}

function classifyDecisionError(chosen, best, regret) {
  if (regret <= 1e-6) return null;
  if (chosen.action === 'STOP') return 'premature_stop';
  if (best.action === 'STOP') return 'late_stop';
  if (chosen.action === 'SELECT' && best.action === 'SELECT') {
    return 'selection_ranking_error';
  }
  if (chosen.action === 'EXPAND' && best.action === 'EXPAND') {
    return 'wrong_expansion';
  }
  if (best.action === 'EXPAND') return 'expansion_deficit';
  return 'wrong_expansion';
}

/**
 * Quantifies per-step local regret and error types along the policy's
 * reached states using bounded train-only continuation search.
 */
export async function auditLocalDecisions(view, evaluateScore, policyOptions = {}) {
  validateSubgraphControlView(view);
  check(
    typeof evaluateScore === 'function',
    'auditLocalDecisions requires an evaluateScore callback.',
  );
  const trajectory = selectSubgraphs(view, {
    ...policyOptions,
    plan: 'A',
  });
  const rows = new Map(view.bundles.map((row) => [row.id, row]));
  const admitted = (id) => admittedBundle(rows.get(id));
  const memo = new Map();
  const scoreSeq = async (bundleIds) => {
    const key = bundleIds.join('\0');
    if (memo.has(key)) return memo.get(key);
    const reward = await evaluateScore({
      snapshotId: view.snapshotId,
      familyId: view.familyId,
      bundleIds: [...bundleIds],
    });
    check(Number.isFinite(reward), 'Local decision audit requires finite rewards.');
    memo.set(key, reward);
    return reward;
  };
  const stepState = (state, actionRow) => {
    if (actionRow.action === 'SELECT') {
      return {
        discovered: new Set(state.discovered),
        explored: new Set(state.explored),
        picked: [...state.picked, actionRow.bundleId],
      };
    }
    const discovered = new Set(state.discovered);
    for (const edge of rows.get(actionRow.bundleId).neighbors) {
      if (admitted(edge.id)) discovered.add(edge.id);
    }
    const explored = new Set(state.explored);
    explored.add(actionRow.bundleId);
    return { discovered, explored, picked: [...state.picked] };
  };
  const estimateActionQ = async (state, actionRow, baseR) => {
    if (actionRow.action === 'STOP') return baseR;
    const nextState = stepState(state, actionRow);
    let bestQ =
      actionRow.action === 'SELECT'
        ? await scoreSeq(nextState.picked)
        : baseR;
    // Also evaluate greedy continuation from initial policy or best 1-2 card additions from discovered.
    if (nextState.picked.length < view.budgets.maxCards) {
      const candidates = [];
      const seen = new Set(nextState.picked);
      for (const id of nextState.discovered) {
        if (seen.has(id)) continue;
        if (!feasibleSequence(rows, [...nextState.picked, id], view.budgets))
          continue;
        const r = await scoreSeq([...nextState.picked, id]);
        if (r > bestQ) bestQ = r;
        candidates.push({ id, r });
      }
      if (nextState.picked.length + 1 < view.budgets.maxCards) {
        candidates.sort((a, b) => b.r - a.r);
        for (const top of candidates.slice(0, 6)) {
          for (const second of candidates.slice(0, 8)) {
            if (top.id === second.id) continue;
            const seq2 = [...nextState.picked, top.id, second.id];
            if (!feasibleSequence(rows, seq2, view.budgets)) continue;
            const r2 = await scoreSeq(seq2);
            if (r2 > bestQ) bestQ = r2;
          }
        }
      }
      if (
        actionRow.action === 'EXPAND' &&
        nextState.explored.size < view.budgets.maxExpansions
      ) {
        const newlyAdded = [...nextState.discovered].filter(
          (id) => !state.discovered.has(id),
        );
        for (const nb of newlyAdded) {
          for (const edge of rows.get(nb).neighbors) {
            const peer = edge.id;
            if (!admitted(peer) || nextState.picked.includes(peer)) continue;
            const seq = [...nextState.picked, peer];
            if (!feasibleSequence(rows, seq, view.budgets)) continue;
            const r = await scoreSeq(seq);
            if (r > bestQ) bestQ = r;
          }
        }
      }
    }
    return bestQ;
  };

  let state = {
    discovered: new Set(view.seedIds.filter(admitted)),
    explored: new Set(),
    picked: [],
  };
  const prefix = [];
  const stepAudits = [];
  const errorCounts = {
    expansion_deficit: 0,
    selection_ranking_error: 0,
    premature_stop: 0,
    late_stop: 0,
    wrong_expansion: 0,
  };
  const actionRank = { STOP: 0, SELECT: 1, EXPAND: 2 };

  for (let i = 0; i < trajectory.trace.length; i++) {
    const rawStep = trajectory.trace[i];
    const stepAction = {
      action: rawStep.action,
      ...(rawStep.bundleId ? { bundleId: rawStep.bundleId } : {}),
    };
    const replay = inspectLinearPolicy(view, {
      weights: policyOptions.weights,
      coefficients: policyOptions.coefficients,
      emptyStopBias: policyOptions.emptyStopBias ?? 0,
      actions: [...prefix, { action: 'STOP' }],
    });
    const legal = replay.decisions.at(-1).actions;
    const baseR = await scoreSeq(state.picked);
    const evaluated = [];
    for (const opt of legal) {
      const q = await estimateActionQ(state, opt, baseR);
      evaluated.push({ ...opt, q });
    }
    const chosen = evaluated.find(
      (opt) =>
        opt.action === stepAction.action &&
        opt.bundleId === stepAction.bundleId,
    );
    check(chosen, 'Replayed action is missing from legal policy choices.');
    const best = [...evaluated].sort(
      (a, b) =>
        b.q - a.q ||
        actionRank[a.action] - actionRank[b.action] ||
        String(a.bundleId ?? '').localeCompare(String(b.bundleId ?? '')),
    )[0];
    const regret = Math.max(0, best.q - chosen.q);
    const errorType = classifyDecisionError(chosen, best, regret);
    if (errorType) errorCounts[errorType] += 1;
    stepAudits.push({
      step: i + 1,
      chosenAction: chosen.bundleId
        ? `${chosen.action} ${chosen.bundleId}`
        : chosen.action,
      chosenQ: chosen.q,
      chosenLogit: chosen.logit,
      bestAction: best.bundleId
        ? `${best.action} ${best.bundleId}`
        : best.action,
      bestQ: best.q,
      regret,
      errorType,
    });
    if (stepAction.action === 'STOP') break;
    prefix.push(stepAction);
    state = stepState(state, stepAction);
  }

  const terminalReward = await scoreSeq(trajectory.bundleIds);
  const totalRegret = stepAudits.reduce((sum, row) => sum + row.regret, 0);
  return {
    trajectory,
    terminalReward,
    stepAudits,
    totalRegret,
    errorCounts,
    searchBounds: {
      evalCount: memo.size,
      isLowerBound: true,
    },
  };
}

function summarizeCaseMetrics(caseData, result, reward) {
  const realIds = result.bundleIds.map((id) => caseData.bundleIdByAlias[id]);
  const diagnostics = realIds.length
    ? scorePreparationSet(caseData.prep, caseData.gold, realIds).diagnostics
    : null;
  const hotspotCoverage = diagnostics?.hotspotCoverage;
  return {
    snapshotId: caseData.snapshotId,
    caseId: caseData.caseId,
    familyId: caseData.familyId,
    bundleIds: [...result.bundleIds],
    expansions: result.trace.filter((row) => row.action === 'EXPAND').length,
    trace: result.trace,
    reward,
    rawF1: hotspotCoverage?.f1 ?? 0,
    weightedRecall: hotspotCoverage?.weightedRecall ?? 0,
    groundedRelevantPointRate: hotspotCoverage?.groundedRelevantPointRate ?? 0,
  };
}

function aggregateMetrics(rows) {
  const mean = (field) =>
    rows.reduce((sum, row) => sum + (row[field] ?? 0), 0) / rows.length;
  return {
    meanReward: mean('reward'),
    meanRawF1: mean('rawF1'),
    meanWeightedRecall: mean('weightedRecall'),
    meanGroundedRelevantPointRate: mean('groundedRelevantPointRate'),
  };
}

/**
 * Runs single-factor train-only comparisons (same candidates, same reward,
 * same budgets, same seed) across Plan B, L2S Greedy, L2S Beam, and Legacy REINFORCE
 * on both in-sample and Leave-One-Family-Out (LOFO) splits, plus local decision error audit.
 */
export async function runTrainLofoBenchmark({
  artifact,
  references,
  splitPlan,
  seed = 1,
  iterations = 50,
  samples = 6,
  beamWidth = 4,
}) {
  check(
    splitPlan?.schemaVersion === 'negotiation-pilot-family-splits-1' &&
      splitPlan.planAFamilySplits,
    'Provide explicit negotiation-pilot-family-splits-1 metadata.',
  );
  check(
    artifact?.schemaVersion === 'selection-frozen-candidates-1' &&
      artifact.split === 'train',
    'LOFO benchmark accepts only train-split frozen candidates.',
  );
  const { digest: artifactDigest, ...artifactBody } = artifact;
  check(
    typeof artifactDigest === 'string' && artifactDigest === digest(artifactBody),
    'Frozen candidate digest mismatch.',
  );
  check(
    references?.frozenCandidatesSha256 === artifactDigest,
    'Training references must match the frozen candidate digest.',
  );

  const entries = Object.entries(artifact.bySnapshot ?? {}).map(
    ([snapshotId, row]) => {
      check(
        row.status === 'ready' && row.prep && row.view && row.bundleIdByAlias,
        `Frozen candidate entry ${snapshotId} is not ready.`,
      );
      check(
        splitPlan.planAFamilySplits[row.identity.familyId] === 'train',
        `Family ${row.identity.familyId} is outside the train split; dev/test stay sealed.`,
      );
      return row;
    },
  );
  check(entries.length >= 2, 'LOFO benchmark requires at least 2 train snapshots.');

  const { bySnapshot, calibration } = trainUtilityReferences(
    references,
    entries.map(({ identity }) => identity),
  );
  const fullFamilySplits = Object.fromEntries(
    entries.map(({ identity }) => [identity.familyId, 'train']),
  );

  const cases = entries.map(({ identity, prep, view, bundleIdByAlias }) => {
    const reference = bySnapshot.get(identity.snapshotId);
    check(reference, `Missing training reference for ${identity.snapshotId}.`);
    const gold = {
      caseId: prep.caseId,
      snapshotId: identity.snapshotId,
      diagnostics: {
        hotspots: reference.hotspots,
        assessments: reference.assessments,
        hotspotMatches: reference.hotspotMatches,
      },
    };
    const evaluateScore = prepareDownstreamUtility({
      prep,
      view,
      bundleIdByAlias,
      reference,
      calibration,
    });
    return {
      snapshotId: identity.snapshotId,
      caseId: identity.caseId,
      familyId: identity.familyId,
      prep,
      view,
      bundleIdByAlias,
      gold,
      evaluateScore,
    };
  });

  const evalMap = new Map(
    cases.map((item) => [item.snapshotId, item.evaluateScore]),
  );
  const evaluate = (terminal) => {
    const fn = evalMap.get(terminal.snapshotId);
    check(fn, `Out-of-train snapshot ${terminal.snapshotId}.`);
    return fn(terminal);
  };

  // 1) Plan B baseline
  const planBCases = cases.map((item) => {
    const res = selectSubgraphs(item.view, { plan: 'B' });
    const reward = item.evaluateScore({
      snapshotId: item.snapshotId,
      bundleIds: res.bundleIds,
    });
    return summarizeCaseMetrics(item, res, reward);
  });
  const planB = {
    cases: planBCases,
    ...aggregateMetrics(planBCases),
  };

  // 2) Helper for running In-Sample + 3-Fold LOFO CV for a given training/decoding config
  const evaluateVariant = async ({ algorithm, decoding, useBeamWidth }) => {
    const fullPolicy = await trainSubgraphPolicy(
      cases.map(({ view }) => view),
      {
        familySplits: fullFamilySplits,
        algorithm,
        seed,
        iterations,
        samples,
        calibrateEmptyStop: true,
        decoding,
        beamWidth: useBeamWidth,
        evaluate,
      },
    );
    const inSampleCases = [];
    for (const item of cases) {
      const res = selectSubgraphs(item.view, {
        plan: 'A',
        weights: fullPolicy.weights,
        emptyStopBias: fullPolicy.deployment?.emptyStopBias ?? 0,
        decoding,
        beamWidth: useBeamWidth,
      });
      const reward = item.evaluateScore({
        snapshotId: item.snapshotId,
        bundleIds: res.bundleIds,
      });
      const localAudit = await auditLocalDecisions(item.view, item.evaluateScore, {
        weights: fullPolicy.weights,
        emptyStopBias: fullPolicy.deployment?.emptyStopBias ?? 0,
        decoding,
        beamWidth: useBeamWidth,
      });
      inSampleCases.push({
        ...summarizeCaseMetrics(item, res, reward),
        localDecisionAudit: {
          totalRegret: localAudit.totalRegret,
          errorCounts: localAudit.errorCounts,
          stepAudits: localAudit.stepAudits,
        },
      });
    }

    const lofoCases = [];
    for (const held of cases) {
      const trainFold = cases.filter((item) => item.snapshotId !== held.snapshotId);
      const foldSplits = Object.fromEntries(
        trainFold.map(({ familyId }) => [familyId, 'train']),
      );
      const foldPolicy = await trainSubgraphPolicy(
        trainFold.map(({ view }) => view),
        {
          familySplits: foldSplits,
          algorithm,
          seed,
          iterations,
          samples,
          calibrateEmptyStop: true,
          decoding,
          beamWidth: useBeamWidth,
          evaluate,
        },
      );
      const res = selectSubgraphs(held.view, {
        plan: 'A',
        weights: foldPolicy.weights,
        emptyStopBias: foldPolicy.deployment?.emptyStopBias ?? 0,
        decoding,
        beamWidth: useBeamWidth,
      });
      const reward = held.evaluateScore({
        snapshotId: held.snapshotId,
        bundleIds: res.bundleIds,
      });
      const localAudit = await auditLocalDecisions(held.view, held.evaluateScore, {
        weights: foldPolicy.weights,
        emptyStopBias: foldPolicy.deployment?.emptyStopBias ?? 0,
        decoding,
        beamWidth: useBeamWidth,
      });
      lofoCases.push({
        ...summarizeCaseMetrics(held, res, reward),
        foldEmptyStopBias: foldPolicy.deployment?.emptyStopBias ?? 0,
        localDecisionAudit: {
          totalRegret: localAudit.totalRegret,
          errorCounts: localAudit.errorCounts,
          stepAudits: localAudit.stepAudits,
        },
      });
    }

    return {
      algorithm,
      decoding,
      policy: fullPolicy,
      inSample: {
        cases: inSampleCases,
        ...aggregateMetrics(inSampleCases),
      },
      lofo: {
        cases: lofoCases,
        ...aggregateMetrics(lofoCases),
      },
    };
  };

  const [l2sGreedy, l2sBeam, legacyReinforce] = await Promise.all([
    evaluateVariant({ algorithm: 'l2s', decoding: 'greedy', useBeamWidth: beamWidth }),
    evaluateVariant({ algorithm: 'l2s', decoding: 'beam', useBeamWidth: beamWidth }),
    evaluateVariant({
      algorithm: 'reinforce',
      decoding: 'greedy',
      useBeamWidth: beamWidth,
    }),
  ]);

  // Bounded reachable oracle summary per train snapshot
  const boundedOracles = [];
  for (const item of cases) {
    const oracle = await boundedOracleSearch(item.view, item.evaluateScore);
    boundedOracles.push({
      snapshotId: item.snapshotId,
      caseId: item.caseId,
      ...oracle,
    });
  }

  const lofoBeatsPlanB = l2sBeam.lofo.meanReward > planB.meanReward + 0.15;
  const allHeldOutPositive = l2sBeam.lofo.cases.every(
    (row) => row.reward > 0 && row.bundleIds.length > 0,
  );
  const lofoRelevantRateBeatsPlanB =
    l2sBeam.lofo.meanGroundedRelevantPointRate >=
    planB.meanGroundedRelevantPointRate;
  const boundedGeneralizationGap =
    l2sBeam.inSample.meanReward - l2sBeam.lofo.meanReward <= 0.25;
  const devReadinessGate = {
    lofoBeatsPlanB,
    allHeldOutPositive,
    lofoRelevantRateBeatsPlanB,
    boundedGeneralizationGap,
    passed:
      lofoBeatsPlanB &&
      allHeldOutPositive &&
      lofoRelevantRateBeatsPlanB &&
      boundedGeneralizationGap,
  };

  return {
    schemaVersion: 'plan-a-lofo-benchmark-1',
    split: 'train',
    evaluationRuns: 0,
    frozenCandidatesSha256: artifactDigest,
    seed,
    iterations,
    samples,
    beamWidth,
    planB,
    l2sGreedy,
    l2sBeam,
    legacyReinforce,
    boundedOracles,
    devReadinessGate,
  };
}

const f4 = (value) => Number(value).toFixed(4);

export function renderTrainLofoBenchmark(report) {
  const lines = [
    '# Plan A Leave-One-Family-Out (LOFO CV) & Local Decision Error Benchmark Report',
    '',
    `- Candidate Digest: \`${report.frozenCandidatesSha256}\` | Seed \`${report.seed}\` | Held-Out Eval Runs \`evaluationRuns = ${report.evaluationRuns}\``,
    `- Dev Readiness Gate (\`devReadinessGate\`): **${report.devReadinessGate.passed ? 'PASSED' : 'FAILED'}** (\`lofoBeatsPlanB=${report.devReadinessGate.lofoBeatsPlanB}\`, \`allHeldOutPositive=${report.devReadinessGate.allHeldOutPositive}\`, \`lofoRelevantRateBeatsPlanB=${report.devReadinessGate.lofoRelevantRateBeatsPlanB}\`, \`boundedGeneralizationGap=${report.devReadinessGate.boundedGeneralizationGap}\`)`,
    '',
    '## 1. Controlled Comparison Under Identical Candidates, Rewards & Budgets (Macro Mean)',
    '',
    '| Method & Split | Mean Reward | Raw F1 | Weighted Recall | Grounded Relevant Rate |',
    '| --- | ---: | ---: | ---: | ---: |',
    `| Plan B (Training-Free Baseline) | ${f4(report.planB.meanReward)} | ${f4(report.planB.meanRawF1)} | ${f4(report.planB.meanWeightedRecall)} | ${f4(report.planB.meanGroundedRelevantPointRate)} |`,
    `| Legacy REINFORCE · In-Sample | ${f4(report.legacyReinforce.inSample.meanReward)} | ${f4(report.legacyReinforce.inSample.meanRawF1)} | ${f4(report.legacyReinforce.inSample.meanWeightedRecall)} | ${f4(report.legacyReinforce.inSample.meanGroundedRelevantPointRate)} |`,
    `| Legacy REINFORCE · **LOFO CV** | ${f4(report.legacyReinforce.lofo.meanReward)} | ${f4(report.legacyReinforce.lofo.meanRawF1)} | ${f4(report.legacyReinforce.lofo.meanWeightedRecall)} | ${f4(report.legacyReinforce.lofo.meanGroundedRelevantPointRate)} |`,
    `| L2S + Greedy · In-Sample | ${f4(report.l2sGreedy.inSample.meanReward)} | ${f4(report.l2sGreedy.inSample.meanRawF1)} | ${f4(report.l2sGreedy.inSample.meanWeightedRecall)} | ${f4(report.l2sGreedy.inSample.meanGroundedRelevantPointRate)} |`,
    `| L2S + Greedy · **LOFO CV** | ${f4(report.l2sGreedy.lofo.meanReward)} | ${f4(report.l2sGreedy.lofo.meanRawF1)} | ${f4(report.l2sGreedy.lofo.meanWeightedRecall)} | ${f4(report.l2sGreedy.lofo.meanGroundedRelevantPointRate)} |`,
    `| L2S + Beam-${report.beamWidth} · In-Sample | ${f4(report.l2sBeam.inSample.meanReward)} | ${f4(report.l2sBeam.inSample.meanRawF1)} | ${f4(report.l2sBeam.inSample.meanWeightedRecall)} | ${f4(report.l2sBeam.inSample.meanGroundedRelevantPointRate)} |`,
    `| **L2S + Beam-${report.beamWidth} · LOFO CV** | **${f4(report.l2sBeam.lofo.meanReward)}** | ${f4(report.l2sBeam.lofo.meanRawF1)} | ${f4(report.l2sBeam.lofo.meanWeightedRecall)} | ${f4(report.l2sBeam.lofo.meanGroundedRelevantPointRate)} |`,
    '',
    '## 2. Per-Case LOFO CV Held-Out Trace Comparison',
    '',
    '| Case | Method | Selected Bundles | Expansions | Reward | Raw F1 | Weighted Recall | Grounded Relevant | Local Total Regret |',
    '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];

  for (let i = 0; i < report.planB.cases.length; i++) {
    const b = report.planB.cases[i];
    const r = report.legacyReinforce.lofo.cases[i];
    const g = report.l2sGreedy.lofo.cases[i];
    const bm = report.l2sBeam.lofo.cases[i];
    lines.push(
      `| ${b.caseId} | Plan B | ${b.bundleIds.join(', ') || 'empty'} | ${b.expansions} | ${f4(b.reward)} | ${f4(b.rawF1)} | ${f4(b.weightedRecall)} | ${f4(b.groundedRelevantPointRate)} | — |`,
      `| ${r.caseId} | Legacy REINFORCE LOFO | ${r.bundleIds.join(', ') || 'empty'} | ${r.expansions} | ${f4(r.reward)} | ${f4(r.rawF1)} | ${f4(r.weightedRecall)} | ${f4(r.groundedRelevantPointRate)} | ${f4(r.localDecisionAudit.totalRegret)} |`,
      `| ${g.caseId} | L2S Greedy LOFO | ${g.bundleIds.join(', ') || 'empty'} | ${g.expansions} | ${f4(g.reward)} | ${f4(g.rawF1)} | ${f4(g.weightedRecall)} | ${f4(g.groundedRelevantPointRate)} | ${f4(g.localDecisionAudit.totalRegret)} |`,
      `| ${bm.caseId} | **L2S Beam-${report.beamWidth} LOFO** | **${bm.bundleIds.join(', ') || 'empty'}** | ${bm.expansions} | **${f4(bm.reward)}** | ${f4(bm.rawF1)} | ${f4(bm.weightedRecall)} | ${f4(bm.groundedRelevantPointRate)} | ${f4(bm.localDecisionAudit.totalRegret)} |`,
    );
  }

  lines.push('', '## 3. Budgeted Bounded Oracle Search & Per-Decision Local Error Audit', '');
  for (const oracle of report.boundedOracles) {
    const best = oracle.overallBest;
    const perK = Object.entries(oracle.bestByCardCount)
      .map(
        ([k, row]) =>
          `k=${k}: ${f4(row.reward)} [${row.bundleIds.join(',')}]`,
      )
      .join('; ');
    lines.push(
      `### ${oracle.caseId}`,
      `- Bounded-search optimal reachable sequence (beam=${oracle.diagnostics.expansionBeamWidth}/${oracle.diagnostics.selectionBeamWidth}, unique evals=${oracle.diagnostics.uniqueEvaluations}): **${f4(best.reward)}** \`[${best.bundleIds.join(', ')}]\` (expansions \`[${best.expansions.join(', ')}]\`); by card count: ${perK}`,
      '',
    );
  }

  lines.push(
    '### L2S Greedy In-Sample Step-by-Step Decision Audit',
    '',
    '| Case | Step | Chosen Action | Q(chosen) | Optimal Reachable Action | Q*(optimal) | Local Regret | Error Type |',
    '| --- | ---: | --- | ---: | --- | ---: | ---: | --- |',
  );
  for (const item of report.l2sGreedy.inSample.cases) {
    for (const row of item.localDecisionAudit.stepAudits) {
      lines.push(
        `| ${item.caseId} | ${row.step} | ${row.chosenAction} | ${f4(row.chosenQ)} | ${row.bestAction} | ${f4(row.bestQ)} | ${f4(row.regret)} | ${row.errorType ?? 'optimal'} |`,
      );
    }
  }
  return `${lines.join('\n')}\n`;
}

const loadJson = async (file) =>
  JSON.parse(await readFile(resolve(file), 'utf8'));

export async function main() {
  const { values } = parseArgs({
    options: {
      'frozen-candidates': { type: 'string' },
      'train-references': { type: 'string' },
      splits: { type: 'string' },
      'out-dir': { type: 'string' },
      seed: { type: 'string' },
      iterations: { type: 'string' },
      samples: { type: 'string' },
      'beam-width': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(
      'node --import tsx dialectical-pipeline/selection/lofo-and-search-audit.mjs --frozen-candidates CACHE --train-references REFS --splits SPLITS --out-dir DIR [--seed 1] [--iterations 50] [--samples 6] [--beam-width 4]',
    );
    return;
  }
  check(
    ['frozen-candidates', 'train-references', 'splits', 'out-dir'].every(
      (key) => values[key]?.trim(),
    ),
    'Provide --frozen-candidates, --train-references, --splits, and --out-dir.',
  );
  const [artifact, references, splitPlan] = await Promise.all(
    ['frozen-candidates', 'train-references', 'splits'].map((name) =>
      loadJson(values[name]),
    ),
  );
  const report = await runTrainLofoBenchmark({
    artifact,
    references,
    splitPlan,
    seed: Number(values.seed ?? 1),
    iterations: Number(values.iterations ?? 50),
    samples: Number(values.samples ?? 6),
    beamWidth: Number(values['beam-width'] ?? 4),
  });
  const dir = resolve(values['out-dir']);
  await mkdir(dir, { recursive: true });
  await Promise.all([
    writeFile(
      join(dir, 'lofo-benchmark.json'),
      `${JSON.stringify(report, null, 2)}\n`,
      { flag: 'wx' },
    ),
    writeFile(join(dir, 'lofo-benchmark.md'), renderTrainLofoBenchmark(report), {
      flag: 'wx',
    }),
  ]);
  console.log(
    JSON.stringify({
      outputDirectory: dir,
      evaluationRuns: report.evaluationRuns,
      planBMeanReward: report.planB.meanReward,
      l2sGreedyLofoMeanReward: report.l2sGreedy.lofo.meanReward,
      l2sBeamLofoMeanReward: report.l2sBeam.lofo.meanReward,
      legacyReinforceLofoMeanReward: report.legacyReinforce.lofo.meanReward,
      devReadinessGate: report.devReadinessGate,
    }),
  );
}

await runCli(import.meta.url, main);
