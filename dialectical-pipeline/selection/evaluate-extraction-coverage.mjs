import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { runCli } from '../cli.mjs';
import {
  scorePreparationDiagnostics,
  scorePreparationSet,
} from '../evaluation/negotiation-prep-replay.mjs';
import {
  classifyPropositionAmbiguity,
  isSubstantiveProposition,
  purifyDialecticalPropositions,
  sealDialecticalSnapshot,
} from '../graph/dialectical-graph.mjs';
import { planDialecticalPairs } from '../graph/argument-context.mjs';
import {
  prepareDialecticalBundles,
  preparationReplayInput,
} from '../pipeline.mjs';
import {
  budgetCalibrationFloor,
  prepareDownstreamUtility,
  trainUtilityReferences,
} from './downstream-utility.mjs';
import { boundedOracleSearch } from './lofo-and-search-audit.mjs';
import { selectSubgraphs, trainSubgraphPolicy } from './subgraph-selector.mjs';

const TRAIN_CASES = [
  {
    key: 'osage',
    name: 'Osage',
    snapshotId: 'bia-osage-minerals-public-before-2013-03-13',
  },
  {
    key: 'epa',
    name: 'EPA',
    snapshotId: 'epa-cdr-public-before-2017-09-13',
  },
  {
    key: 'port',
    name: 'Port St. Lucie',
    snapshotId: 'port-st-lucie-local298-public-before-2026-02-02',
  },
];

const json = async (path) => JSON.parse(await readFile(path, 'utf8'));

function buildSameRoundReference(row, candidates, freshReview, historicalRef) {
  const freshAssess = new Map(
    freshReview.assessments.map((item) => [item.id, item]),
  );
  const histAssess = new Map(
    (historicalRef?.assessments ?? []).map((item) => [item.id, item]),
  );
  const freshMatchesByAtom = new Map();
  for (const m of freshReview.hotspotMatches) {
    if (m.score !== 1) continue;
    if (!freshMatchesByAtom.has(m.atomId))
      freshMatchesByAtom.set(m.atomId, new Set());
    freshMatchesByAtom.get(m.atomId).add(m.hotspotId);
  }
  const histMatchesByAtom = new Map();
  for (const m of historicalRef?.hotspotMatches ?? []) {
    if (m.score !== 1) continue;
    if (!histMatchesByAtom.has(m.atomId))
      histMatchesByAtom.set(m.atomId, new Set());
    histMatchesByAtom.get(m.atomId).add(m.hotspotId);
  }
  const propsById = new Map(row.graph.propositions.map((p) => [p.id, p]));
  const edgesById = new Map(row.graph.edges.map((e) => [e.id, e]));

  const assessments = [];
  const hotspotMatches = [];
  const seenPoints = new Set();
  for (const bundle of candidates.bundles) {
    const rawId = bundle.id.replace(/^card:/u, '');
    const isEdge = edgesById.has(rawId);
    const isProp = propsById.has(rawId);
    const sameRoundAtomId = isEdge
      ? `edge:${rawId}`
      : isProp
        ? `node:${rawId}`
        : null;
    for (const point of bundle.card.displayedPoints) {
      if (seenPoints.has(point.id)) continue;
      seenPoints.add(point.id);
      const isFocus = point.id.endsWith(':focus');
      if (isFocus && sameRoundAtomId && freshAssess.has(sameRoundAtomId)) {
        const rating = freshAssess.get(sameRoundAtomId);
        assessments.push({
          id: point.id,
          grounded: Boolean(rating.grounded),
          actionable: Boolean(rating.actionable),
        });
        for (const hotspotId of freshMatchesByAtom.get(sameRoundAtomId) ?? []) {
          hotspotMatches.push({ atomId: point.id, hotspotId, score: 1 });
        }
      } else if (histAssess.has(point.id)) {
        const rating = histAssess.get(point.id);
        assessments.push({
          id: point.id,
          grounded: Boolean(rating.grounded),
          actionable: Boolean(rating.actionable),
        });
        if (!point.isGenericPrompt) {
          for (const hotspotId of histMatchesByAtom.get(point.id) ?? []) {
            hotspotMatches.push({ atomId: point.id, hotspotId, score: 1 });
          }
        }
      } else {
        // Conservative non-optimistic fallback for newly generated generic verify prompts
        assessments.push({
          id: point.id,
          grounded: false,
          actionable: false,
        });
      }
    }
  }
  return {
    snapshotId: row.graph.snapshot.snapshotId,
    caseId: row.graph.snapshot.caseId,
    familyId: row.graph.snapshot.familyId,
    sourceSha256: row.graph.snapshot.sourceSha256,
    hotspots: historicalRef.hotspots,
    assessments,
    hotspotMatches,
  };
}

function summarizeCaseScore(caseMeta, prep, reference, bundleIds, selection) {
  const gold = {
    caseId: prep.caseId,
    snapshotId: prep.snapshotId,
    diagnostics: {
      hotspots: reference.hotspots,
      assessments: reference.assessments,
      hotspotMatches: reference.hotspotMatches,
    },
  };
  const subst = scorePreparationSet(prep, gold, bundleIds, {
    hotspotScope: 'substantive',
  });
  const allPts = scorePreparationSet(prep, gold, bundleIds, {
    hotspotScope: 'all_points',
  });
  const cov = subst.diagnostics.hotspotCoverage;
  const covAll = allPts.diagnostics.hotspotCoverage;
  return {
    name: caseMeta.name,
    snapshotId: caseMeta.snapshotId,
    cards: subst.costs.cards,
    sources: subst.costs.sources,
    briefBytes: subst.costs.briefBytes,
    expansions: selection
      ? selection.trace.filter((t) => t.action === 'EXPAND').length
      : null,
    bundleIds,
    matchedHotspots: cov?.matched ?? 0,
    referenceHotspots: cov?.referenceCount ?? reference.hotspots.length,
    plainRecall: (cov?.matched ?? 0) / reference.hotspots.length,
    weightedRecall: cov?.weightedRecall ?? 0,
    precision: cov?.precision ?? 0,
    f1: cov?.f1 ?? 0,
    cardPrecision: cov?.cardPrecision ?? 0,
    cardF1: cov?.cardF1 ?? 0,
    allPointsPrecision: covAll?.precision ?? 0,
    allPointsF1: covAll?.f1 ?? 0,
    faithfulness: subst.diagnostics.effectiveResponse.faithfulness.rate ?? 0,
    actionableSpecificity:
      subst.diagnostics.effectiveResponse.actionableSpecificity.rate ?? 0,
  };
}

function macroAvg(rows) {
  const mean = (fn) => rows.reduce((s, r) => s + fn(r), 0) / rows.length;
  return {
    cards: Number(mean((r) => r.cards).toFixed(2)),
    sources: Number(mean((r) => r.sources).toFixed(2)),
    briefBytes: Number(mean((r) => r.briefBytes).toFixed(1)),
    plainRecall: Number(mean((r) => r.plainRecall).toFixed(4)),
    weightedRecall: Number(mean((r) => r.weightedRecall).toFixed(4)),
    precision: Number(mean((r) => r.precision).toFixed(4)),
    f1: Number(mean((r) => r.f1).toFixed(4)),
    cardF1: Number(mean((r) => r.cardF1).toFixed(4)),
    allPointsF1: Number(mean((r) => r.allPointsF1).toFixed(4)),
    faithfulness: Number(mean((r) => r.faithfulness).toFixed(4)),
  };
}

async function runArmEvaluation({
  label,
  prepareOptions,
  dataset,
  trainingOptions,
  useLinguisticAmbiguity = true,
  includeOracle = true,
}) {
  process.stderr.write(`[eval] Starting ${label}...\n`);
  const prepared = [];
  for (const entry of dataset) {
    const graphInput = useLinguisticAmbiguity
      ? {
          ...entry.row.graph,
          propositions: entry.row.graph.propositions.map((p) => ({
            ...p,
            status: classifyPropositionAmbiguity(p.text),
          })),
        }
      : entry.row.graph;
    const candidates = await prepareDialecticalBundles(graphInput, {
      query: entry.row.query,
      budgets: entry.budgets,
      ...prepareOptions,
    });
    const prep = preparationReplayInput(
      graphInput,
      candidates,
      entry.budgets,
    );
    const reference = buildSameRoundReference(
      entry.row,
      candidates,
      entry.freshReview,
      entry.historicalRef,
    );
    const calibration = budgetCalibrationFloor(entry.budgets);
    const evaluate = prepareDownstreamUtility({
      prep,
      view: candidates.view,
      bundleIdByAlias: candidates.bundleIdByAlias,
      reference,
      calibration,
    });
    prepared.push({
      ...entry,
      graphInput,
      candidates,
      prep,
      reference,
      calibration,
      evaluate,
    });
  }

  const familySplits = Object.fromEntries(
    prepared.map((p) => [p.graphInput.snapshot.familyId, 'train']),
  );
  const bySnapshot = Object.fromEntries(
    prepared.map((p) => [p.graphInput.snapshot.snapshotId, p.evaluate]),
  );

  // Train once in-sample and once per LOFO fold; decode with both greedy and beam.
  const inSamplePolicy = await trainSubgraphPolicy(
    prepared.map((p) => p.candidates.view),
    {
      ...trainingOptions,
      familySplits,
      evaluate: (terminal) => bySnapshot[terminal.snapshotId](terminal),
    },
  );
  const decodeSet = (policies, decoding) =>
    prepared.map((p, idx) => {
      const pol = Array.isArray(policies) ? policies[idx] : policies;
      const selection = selectSubgraphs(p.candidates.view, {
        plan: 'A',
        decoding,
        weights: pol.weights,
        coefficients: pol.coefficients,
        emptyStopBias: pol.deployment?.emptyStopBias ?? 0,
      });
      const realIds = selection.bundleIds.map(
        (alias) => p.candidates.bundleIdByAlias[alias],
      );
      return summarizeCaseScore(
        p.caseMeta,
        p.prep,
        p.reference,
        realIds,
        selection,
      );
    });

  const foldPolicies = [];
  for (let held = 0; held < prepared.length; held++) {
    const trainFold = prepared.filter((_, idx) => idx !== held);
    const foldSplits = Object.fromEntries(
      trainFold.map((p) => [p.graphInput.snapshot.familyId, 'train']),
    );
    const foldEval = Object.fromEntries(
      trainFold.map((p) => [p.graphInput.snapshot.snapshotId, p.evaluate]),
    );
    foldPolicies.push(
      await trainSubgraphPolicy(
        trainFold.map((p) => p.candidates.view),
        {
          ...trainingOptions,
          familySplits: foldSplits,
          evaluate: (terminal) => foldEval[terminal.snapshotId](terminal),
        },
      ),
    );
  }

  const inSampleGreedyRows = decodeSet(inSamplePolicy, 'greedy');
  const inSampleBeamRows = decodeSet(inSamplePolicy, 'beam');
  const lofoGreedyRows = decodeSet(foldPolicies, 'greedy');
  const lofoBeamRows = decodeSet(foldPolicies, 'beam');

  let oracleRows = null;
  if (includeOracle) {
    oracleRows = [];
    for (const p of prepared) {
      const search = await boundedOracleSearch(p.candidates.view, p.evaluate, {
        maxBeamStates: 10,
        maxSelectionPool: 12,
        maxSelectionBeam: 5,
      });
      const realIds = search.overallBest.bundleIds.map(
        (alias) => p.candidates.bundleIdByAlias[alias],
      );
      oracleRows.push(
        summarizeCaseScore(p.caseMeta, p.prep, p.reference, realIds, null),
      );
    }
  }

  const parityStats = {
    meanCandidateBundles: Number(
      (
        prepared.reduce((s, p) => s + p.candidates.bundles.length, 0) /
        prepared.length
      ).toFixed(1),
    ),
    meanReachableAdmitted: Number(
      (
        prepared.reduce((s, p) => {
          const rows = new Map(p.candidates.view.bundles.map((b) => [b.id, b]));
          const vis = new Set(p.candidates.view.seedIds);
          const q = [...vis];
          for (let i = 0; i < q.length; i++) {
            for (const e of rows.get(q[i])?.neighbors ?? []) {
              if (!vis.has(e.id) && !rows.get(e.id)?.blockedReasons.length) {
                vis.add(e.id);
                q.push(e.id);
              }
            }
          }
          return s + vis.size;
        }, 0) / prepared.length
      ).toFixed(1),
    ),
  };

  process.stderr.write(`[eval] Finished ${label}.\n`);
  return {
    label,
    prepareOptions,
    useLinguisticAmbiguity,
    inSampleWeights: inSamplePolicy.weights,
    parityStats,
    greedy: {
      inSample: { macro: macroAvg(inSampleGreedyRows), cases: inSampleGreedyRows },
      lofo: { macro: macroAvg(lofoGreedyRows), cases: lofoGreedyRows },
    },
    beam: {
      inSample: { macro: macroAvg(inSampleBeamRows), cases: inSampleBeamRows },
      lofo: { macro: macroAvg(lofoBeamRows), cases: lofoBeamRows },
    },
    ...(oracleRows
      ? { boundedOracle: { macro: macroAvg(oracleRows), cases: oracleRows } }
      : {}),
  };
}

export async function main() {
  const { values } = parseArgs({
    options: {
      'output-dir': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const pool = await json(
    'outputs/dialectical-transcript-pilot-2026-11-29/retrain-budget-f1-topology/frozen-candidates.json',
  );
  const frozenRefs = await json(
    'outputs/dialectical-transcript-pilot-2026-11-29/retrain-budget-f1-topology/train-references.json',
  );
  const manifest = await json(
    'outputs/dialectical-transcript-pilot-2026-11-29/model-input/manifest.json',
  );
  const rawComparison = await json(
    'outputs/dialectical-transcript-pilot-2026-11-29/raw-graph-transcript-alignment/comparison.json',
  );
  if (pool.split !== 'train' || rawComparison.split !== 'train') {
    throw new Error('Evaluation strictly requires train split only.');
  }
  const dataset = await Promise.all(
    TRAIN_CASES.map(async (caseMeta) => {
      const row = pool.bySnapshot[caseMeta.snapshotId];
      const freshReview = await json(
        `outputs/dialectical-transcript-pilot-2026-11-29/raw-graph-transcript-alignment/review-only/${caseMeta.key}.json`,
      );
      const historicalRef = frozenRefs.bySnapshot[caseMeta.snapshotId];
      // Verify train utility boundary helper on each case
      trainUtilityReferences(
        {
          schemaVersion: 'train-downstream-utility-1',
          calibration: frozenRefs.calibration,
          bySnapshot: { [caseMeta.snapshotId]: historicalRef },
        },
        [row.graph.snapshot],
      );
      return {
        caseMeta,
        row,
        freshReview,
        historicalRef,
        budgets: row.prep.budgets,
      };
    }),
  );

  // Fresh Step 1 extractive + multi-channel pair diagnostics on sealed train snapshots
  const graphBuildDiagnostics = manifest.cases.map((entry) => {
    const sid = entry.snapshot.snapshotId;
    const oldGraph = pool.bySnapshot[sid].graph;
    const sealed = sealDialecticalSnapshot(entry.snapshot);
    const props = sealed.passages.map((p) => ({
      id: `prop:${p.id}:0`,
      passageId: p.id,
      documentId: p.documentId,
      text: p.text,
      status: classifyPropositionAmbiguity(p.text),
      turn: p.turn,
    }));
    const planned = planDialecticalPairs(props, sealed.passages, {
      plan: 'B',
      localRadius: 2,
      denseTop: 2,
      crossDocumentTop: 2,
      maxPlannedPairs: 300,
      includeAmbiguous: true,
    });
    return {
      snapshotId: sid,
      oldPassages: oldGraph.passages.length,
      newPassages: sealed.passages.length,
      oldResolved: oldGraph.propositions.filter((p) => p.status === 'resolved')
        .length,
      newResolved: props.filter((p) => p.status === 'resolved').length,
      oldPairs: oldGraph.candidatePairs.length,
      newPairs: planned.candidatePairs.length,
      candidateBudget: planned.candidateBudget,
    };
  });

function computeRawGraphParetoSweep(dataset) {
  const levels = [
    {
      id: 'allGraph',
      label: 'Raw full graph (all nodes + existing edges)',
      includeEdges: true,
      filter: (props) => props,
    },
    {
      id: 'allNodes',
      label: 'All nodes (drop zero-recall redundant edges)',
      includeEdges: false,
      filter: (props) => props,
    },
    {
      id: 'noStubsDisclaimers',
      label: 'Drop short/verbless stubs & editorial disclaimers',
      includeEdges: false,
      filter: (props) => props.filter((p) => isSubstantiveProposition(p.text)),
    },
    {
      id: 'purify_0.28',
      label: 'Substantive + near-duplicate dedup (<0.28)',
      includeEdges: false,
      filter: (props) =>
        purifyDialecticalPropositions(props, { dedupThreshold: 0.28 }).kept,
    },
    {
      id: 'purify_0.22_pareto_knee',
      label: 'Pareto Knee: Substantive + dedup (<0.22)',
      includeEdges: false,
      filter: (props) =>
        purifyDialecticalPropositions(props, { dedupThreshold: 0.22 }).kept,
    },
    {
      id: 'purify_0.18_overpruned',
      label: 'Over-pruned: Substantive + dedup (<0.18)',
      includeEdges: false,
      filter: (props) =>
        purifyDialecticalPropositions(props, { dedupThreshold: 0.18 }).kept,
    },
  ];
  const sweep = levels.map((cfg) => {
    const perCase = dataset.map(({ caseMeta, row, freshReview, historicalRef }) => {
      const kept = cfg.filter(row.graph.propositions);
      const pts = kept.map((p) => ({
        id: `node:${p.id}`,
        text: p.text.trim(),
        anchors: p.anchors,
        state: 'verified_fact',
      }));
      if (cfg.includeEdges) {
        const byId = new Map(row.graph.propositions.map((p) => [p.id, p]));
        for (const e of row.graph.edges) {
          pts.push({
            id: `edge:${e.id}`,
            text: e.type,
            anchors: [...byId.get(e.from).anchors, ...byId.get(e.to).anchors],
            state: 'verified_fact',
          });
        }
      }
      const cov = scorePreparationDiagnostics({
        points: pts,
        content: pts.map((x) => x.text).join('\n'),
        sources: row.prep.sources,
        reference: {
          hotspots: historicalRef.hotspots,
          assessments: freshReview.assessments,
          hotspotMatches: freshReview.hotspotMatches,
        },
      }).hotspotCoverage;
      return {
        name: caseMeta.name,
        units: pts.length,
        matched: cov.matched,
        hotspots: cov.referenceCount,
        plainRecall: cov.matched / cov.referenceCount,
        weightedRecall: cov.weightedRecall,
        precision: cov.precision,
        f1: cov.f1,
      };
    });
    const mean = (fn) => perCase.reduce((s, r) => s + fn(r), 0) / perCase.length;
    return {
      id: cfg.id,
      label: cfg.label,
      totalUnits: perCase.reduce((s, r) => s + r.units, 0),
      plainRecall: Number(mean((r) => r.plainRecall).toFixed(4)),
      weightedRecall: Number(mean((r) => r.weightedRecall).toFixed(4)),
      precision: Number(mean((r) => r.precision).toFixed(4)),
      f1: Number(mean((r) => r.f1).toFixed(4)),
      cases: perCase,
    };
  });
  const baseRecall = sweep[0].weightedRecall;
  const paretoBalancePoint =
    [...sweep]
      .filter((s) => s.weightedRecall >= baseRecall - 1e-6)
      .sort((a, b) => b.f1 - a.f1)[0] ?? sweep[0];
  return { paretoBalancePoint, sweep };
}

  const rawGraphPareto = computeRawGraphParetoSweep(dataset);

  const trainingOptions = {
    algorithm: 'l2s',
    iterations: 20,
    rolloutsPerCase: 3,
    learningRate: 0.15,
    l2Scale: 0.45,
    seed: 17,
    calibrateEmptyStop: true,
  };

  const arms = {
    raw_retrieval: await runArmEvaluation({
      label: 'Arm 1: Raw Passage Retrieval (Purified)',
      prepareOptions: {
        candidateMode: 'raw_retrieval',
        purifyPropositions: true,
      },
      dataset,
      trainingOptions,
      useLinguisticAmbiguity: true,
    }),
    graph_only_legacy: await runArmEvaluation({
      label: 'Arm 2a: Graph Only (Legacy Regex + Bare Support)',
      prepareOptions: {
        candidateMode: 'graph_only',
        includeBareSupportCards: true,
        purifyPropositions: false,
      },
      dataset,
      trainingOptions,
      useLinguisticAmbiguity: false,
    }),
    graph_only_linguistic: await runArmEvaluation({
      label: 'Arm 2b: Graph Only (v1 Baseline, Linguistic Only)',
      prepareOptions: {
        candidateMode: 'graph_only',
        includeBareSupportCards: true,
        purifyPropositions: false,
      },
      dataset,
      trainingOptions,
      useLinguisticAmbiguity: true,
      includeOracle: false,
    }),
    graph_only_purified: await runArmEvaluation({
      label: 'Arm 2c: Graph Only (Pareto Purified + Non-Support Edges)',
      prepareOptions: {
        candidateMode: 'graph_only',
        includeBareSupportCards: false,
        purifyPropositions: true,
      },
      dataset,
      trainingOptions,
      useLinguisticAmbiguity: true,
      includeOracle: true,
    }),
    graph_plus_raw: await runArmEvaluation({
      label: 'Arm 3: Graph + Raw Hybrid (Pareto Purified)',
      prepareOptions: {
        candidateMode: 'graph_plus_raw',
        includeBareSupportCards: false,
        purifyPropositions: true,
      },
      dataset,
      trainingOptions,
      useLinguisticAmbiguity: true,
    }),
  };

  const ablations = {
    with_bare_support_cards: await runArmEvaluation({
      label: 'Ablation: Keep Bare Support Cards Enabled (Arm 2c baseline)',
      prepareOptions: {
        candidateMode: 'graph_only',
        includeBareSupportCards: true,
        purifyPropositions: true,
      },
      dataset,
      trainingOptions,
      useLinguisticAmbiguity: true,
      includeOracle: false,
    }),
    no_edge_standalones: await runArmEvaluation({
      label: 'Ablation: Graph+Raw without Edge-Endpoint Standalones',
      prepareOptions: {
        candidateMode: 'graph_plus_raw',
        keepEdgeEndpointStandalones: false,
        purifyPropositions: true,
      },
      dataset,
      trainingOptions,
      useLinguisticAmbiguity: true,
      includeOracle: false,
    }),
    no_relation_labels: await runArmEvaluation({
      label: 'Ablation: Fixed Evidence, Relation Labels OFF',
      prepareOptions: {
        candidateMode: 'graph_plus_raw',
        useRelationLabels: false,
        purifyPropositions: true,
      },
      dataset,
      trainingOptions,
      useLinguisticAmbiguity: true,
      includeOracle: false,
    }),
    no_graph_adjacency: await runArmEvaluation({
      label: 'Ablation: Fixed Evidence, Graph Adjacency OFF',
      prepareOptions: {
        candidateMode: 'graph_plus_raw',
        useGraphAdjacency: false,
        purifyPropositions: true,
      },
      dataset,
      trainingOptions,
      useLinguisticAmbiguity: true,
      includeOracle: false,
    }),
  };

  const rawMacro = {
    allGraph: rawComparison.macro.allGraph,
    allNodes: rawComparison.macro.allNodes,
    resolvedGraph: rawComparison.macro.resolvedGraph,
    paretoBalancePoint: rawGraphPareto.paretoBalancePoint,
    legacyL2sRescored: rawComparison.macro.finalRescored,
  };
  const targets = {
    vsOriginalAllGraph: {
      minWeightedRecall: Number((rawMacro.allGraph.weightedRecall * 0.1).toFixed(4)),
      minPlainRecall: Number((rawMacro.allGraph.recall * 0.1).toFixed(4)),
      minF1Plus10: Number((rawMacro.allGraph.f1 * 1.1).toFixed(4)),
      minF1Plus15: Number((rawMacro.allGraph.f1 * 1.15).toFixed(4)),
    },
    vsParetoBalancePoint: {
      minWeightedRecall: Number(
        (rawMacro.paretoBalancePoint.weightedRecall * 0.1).toFixed(4),
      ),
      minPlainRecall: Number(
        (rawMacro.paretoBalancePoint.plainRecall * 0.1).toFixed(4),
      ),
      minF1Plus15: Number(
        (rawMacro.paretoBalancePoint.f1 * 1.15).toFixed(4),
      ),
    },
  };

  const report = {
    split: 'train',
    evaluationRuns: 0,
    rawMacro,
    rawGraphPareto,
    targets,
    graphBuildDiagnostics,
    arms,
    ablations,
  };

  if (values['output-dir']) {
    await mkdir(values['output-dir'], { recursive: true });
    await writeFile(
      join(values['output-dir'], 'coverage-report.json'),
      JSON.stringify(report, null, 2) + '\n',
    );
  }
  console.log(
    JSON.stringify(
      {
        rawMacro,
        rawGraphParetoSweep: rawGraphPareto.sweep.map(
          ({ id, totalUnits, plainRecall, weightedRecall, precision, f1 }) => ({
            id,
            totalUnits,
            plainRecall,
            weightedRecall,
            precision,
            f1,
          }),
        ),
        targets,
        graphBuildDiagnostics,
        summary: Object.fromEntries(
          [...Object.entries(arms), ...Object.entries(ablations)].map(
            ([k, v]) => [
              k,
              {
                greedy: { inSample: v.greedy.inSample.macro, lofo: v.greedy.lofo.macro },
                beam: { inSample: v.beam.inSample.macro, lofo: v.beam.lofo.macro },
                ...(v.boundedOracle ? { oracle: v.boundedOracle.macro } : {}),
                parity: v.parityStats,
              },
            ],
          ),
        ),
      },
      null,
      2,
    ),
  );
}

await runCli(import.meta.url, main);
