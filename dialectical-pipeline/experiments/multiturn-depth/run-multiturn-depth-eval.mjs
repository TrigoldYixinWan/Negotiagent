import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { runCli } from '../../cli.mjs';
import {
  buildHotspotDepthChains,
  scoreMultiTurnDepthRecall,
} from '../../evaluation/multiturn-depth-recall.mjs';
import {
  classifyPropositionAmbiguity,
  isSubstantiveProposition,
  purifyDialecticalPropositions,
  sealDialecticalSnapshot,
} from '../../graph/dialectical-graph.mjs';
import { prepareDialecticalBundles } from '../../pipeline.mjs';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(SCRIPT_DIR, '..', '..', '..');

const DEFAULT_OUT_DIR = join(
  REPO_ROOT,
  'dialectical-pipeline',
  'artifacts',
  'multiturn-depth',
);

const CASES = [
  {
    key: 'osage',
    name: 'Osage',
    slice: 'train_federal',
    snapshotId: 'bia-osage-minerals-public-before-2013-03-13',
  },
  {
    key: 'epa',
    name: 'EPA',
    slice: 'train_federal',
    snapshotId: 'epa-cdr-public-before-2017-09-13',
  },
  {
    key: 'port',
    name: 'Port St. Lucie',
    slice: 'train_labor',
    snapshotId: 'port-st-lucie-local298-public-before-2026-02-02',
  },
  {
    key: 'w3c',
    name: 'W3C AGWG',
    slice: 'blind_ood',
    snapshotId: 'w3c-agwg-public-2024-09-24-before',
  },
  {
    key: 'fda',
    name: 'FDA PDUFA7',
    slice: 'blind_ood',
    snapshotId: 'fda-pdufa7-finance-before-2021-01-27',
  },
  {
    key: 'spokane',
    name: 'Spokane',
    slice: 'same_domain_labor',
    snapshotId: 'spokane-county-master-coalition-before-2022-03-30',
  },
];

const DIALECTICAL_ARM_CONFIGS = {
  graph_only_purified: {
    label: 'Dialectical `graph_only_purified`',
    prepareOptions: {
      candidateMode: 'graph_only',
      includeBareSupportCards: false,
      purifyPropositions: true,
    },
    useLinguisticAmbiguity: true,
  },
  raw_retrieval: {
    label: 'Dialectical `raw_retrieval` (Purified)',
    prepareOptions: { candidateMode: 'raw_retrieval', purifyPropositions: true },
    useLinguisticAmbiguity: true,
  },
  graph_only_linguistic: {
    label: 'Dialectical `graph_only_linguistic` (v1)',
    prepareOptions: {
      candidateMode: 'graph_only',
      includeBareSupportCards: true,
      purifyPropositions: false,
    },
    useLinguisticAmbiguity: true,
  },
  graph_plus_raw: {
    label: 'Dialectical `graph_plus_raw` (Hybrid)',
    prepareOptions: {
      candidateMode: 'graph_plus_raw',
      includeBareSupportCards: false,
      purifyPropositions: true,
    },
    useLinguisticAmbiguity: true,
  },
};

const CHATBOT_PROFILES = [
  { id: 'long_context_default', label: 'Chatbot `long_context_default`' },
  { id: 'long_context_matched4', label: 'Chatbot `long_context_matched4`' },
  { id: 'hybrid_rag_matched4', label: 'Chatbot `hybrid_rag_matched4`' },
];

const readJson = async (p) => JSON.parse(await readFile(p, 'utf8'));
const round4 = (n) => (n == null ? null : Number(n.toFixed(4)));
const mean = (values) => {
  const valid = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  return valid.length
    ? round4(valid.reduce((s, v) => s + v, 0) / valid.length)
    : null;
};

function buildTrainReference({ row, candidates, freshReview, historicalRef }) {
  const freshAssess = new Map(freshReview.assessments.map((i) => [i.id, i]));
  const histAssess = new Map(
    (historicalRef?.assessments ?? []).map((i) => [i.id, i]),
  );
  const freshMatchesByAtom = new Map();
  for (const m of freshReview.hotspotMatches) {
    if (m.score !== 1) continue;
    if (!freshMatchesByAtom.has(m.atomId)) freshMatchesByAtom.set(m.atomId, new Set());
    freshMatchesByAtom.get(m.atomId).add(m.hotspotId);
  }
  const histMatchesByAtom = new Map();
  for (const m of historicalRef?.hotspotMatches ?? []) {
    if (m.score !== 1) continue;
    if (!histMatchesByAtom.has(m.atomId)) histMatchesByAtom.set(m.atomId, new Set());
    histMatchesByAtom.get(m.atomId).add(m.hotspotId);
  }
  const propsById = new Map(row.graph.propositions.map((p) => [p.id, p]));
  const edgesById = new Map(row.graph.edges.map((e) => [e.id, e]));
  const assessments = [];
  const hotspotMatches = [];
  const seen = new Set();
  for (const bundle of candidates.bundles) {
    const rawId = bundle.id.replace(/^card:/u, '');
    const sameRoundAtomId = edgesById.has(rawId)
      ? `edge:${rawId}`
      : propsById.has(rawId)
        ? `node:${rawId}`
        : null;
    for (const point of bundle.card.displayedPoints) {
      if (seen.has(point.id)) continue;
      seen.add(point.id);
      if (point.id.endsWith(':focus') && sameRoundAtomId && freshAssess.has(sameRoundAtomId)) {
        const rating = freshAssess.get(sameRoundAtomId);
        assessments.push({
          id: point.id,
          grounded: Boolean(rating.grounded),
          actionable: Boolean(rating.actionable),
        });
        for (const hid of freshMatchesByAtom.get(sameRoundAtomId) ?? []) {
          hotspotMatches.push({ atomId: point.id, hotspotId: hid, score: 1 });
        }
      } else if (histAssess.has(point.id)) {
        const rating = histAssess.get(point.id);
        assessments.push({
          id: point.id,
          grounded: Boolean(rating.grounded),
          actionable: Boolean(rating.actionable),
        });
        if (!point.isGenericPrompt) {
          for (const hid of histMatchesByAtom.get(point.id) ?? []) {
            hotspotMatches.push({ atomId: point.id, hotspotId: hid, score: 1 });
          }
        }
      } else {
        assessments.push({ id: point.id, grounded: false, actionable: false });
      }
    }
  }
  return { assessments, hotspotMatches };
}

function buildNewCaseReference({ graph, candidates, pointScores }) {
  const assessMap = new Map(pointScores.assessments.map((i) => [i.id, i]));
  const matchesByAtom = new Map();
  for (const m of pointScores.hotspotMatches) {
    if (m.score !== 1) continue;
    if (!matchesByAtom.has(m.atomId)) matchesByAtom.set(m.atomId, new Set());
    matchesByAtom.get(m.atomId).add(m.hotspotId);
  }
  const propIds = new Set(graph.propositions.map((p) => p.id));
  const edgeIds = new Set(graph.edges.map((e) => e.id));
  const assessments = [];
  const hotspotMatches = [];
  const seen = new Set();
  for (const bundle of candidates.bundles) {
    const rawId = bundle.id.replace(/^card:/u, '');
    const sourceAtomId = propIds.has(rawId)
      ? `node:${rawId}`
      : edgeIds.has(rawId)
        ? `edge:${rawId}`
        : null;
    for (const point of bundle.card.displayedPoints) {
      if (seen.has(point.id)) continue;
      seen.add(point.id);
      if (point.id.endsWith(':focus') && sourceAtomId && assessMap.has(sourceAtomId)) {
        const rating = assessMap.get(sourceAtomId);
        assessments.push({
          id: point.id,
          grounded: Boolean(rating.grounded),
          actionable: Boolean(rating.actionable),
        });
        for (const hid of matchesByAtom.get(sourceAtomId) ?? []) {
          hotspotMatches.push({ atomId: point.id, hotspotId: hid, score: 1 });
        }
      } else {
        assessments.push({ id: point.id, grounded: false, actionable: false });
      }
    }
  }
  return { assessments, hotspotMatches };
}

function aggregateArmRows(rows, scopeKey, gateKey) {
  const pick = (r) => r.evaluations[`${scopeKey}:${gateKey}`];
  const d1 = rows.map((r) => pick(r).overall.depth1);
  const d2 = rows.map((r) => pick(r).overall.depth2);
  const d3 = rows.map((r) => pick(r).overall.depth3);
  const mt = rows
    .filter((r) => pick(r).multiTurnSubset.hotspotCount > 0)
    .map((r) => pick(r).multiTurnSubset);

  const d1W = mean(d1.map((x) => x.weightedRecall));
  const d2W = mean(d2.map((x) => x.weightedRecall));
  const d3W = mean(d3.map((x) => x.weightedRecall));
  const d1F1 = mean(d1.map((x) => x.f1));
  const d2F1 = mean(d2.map((x) => x.f1));
  const d3F1 = mean(d3.map((x) => x.f1));

  return {
    caseCount: rows.length,
    depth1: {
      plainRecall: mean(d1.map((x) => x.plainRecall)),
      weightedRecall: d1W,
      precision: mean(d1.map((x) => x.precision)),
      f1: d1F1,
    },
    depth2: {
      plainRecall: mean(d2.map((x) => x.plainRecall)),
      weightedRecall: d2W,
      precision: mean(d2.map((x) => x.precision)),
      f1: d2F1,
    },
    depth3: {
      plainRecall: mean(d3.map((x) => x.plainRecall)),
      weightedRecall: d3W,
      precision: mean(d3.map((x) => x.precision)),
      f1: d3F1,
    },
    retentionVsDepth1: {
      depth2Weighted: d1W > 0 ? round4(d2W / d1W) : null,
      depth3Weighted: d1W > 0 ? round4(d3W / d1W) : null,
      depth2F1: d1F1 > 0 ? round4(d2F1 / d1F1) : null,
      depth3F1: d1F1 > 0 ? round4(d3F1 / d1F1) : null,
    },
    multiTurnOnlySubset: {
      casesWithMultiTurn: mt.length,
      depth2SurvivalGivenD1: mean(mt.map((x) => x.depth2SurvivalGivenD1)),
      depth3SurvivalGivenD1: mean(mt.map((x) => x.depth3SurvivalGivenD1)),
    },
    meanAchievedDepthOnMatched: mean(
      rows.map((r) => pick(r).meanAchievedDepthOnMatched),
    ),
  };
}

function renderSummaryMarkdown(report) {
  const lines = [
    '# Progressive Multi-Turn Follow-Up Recall (Depth-1 / Depth-2 / Depth-3) Re-Evaluation',
    '',
    `- **Generated At**: ${report.generatedAt}`,
    `- **Retraining / LLM Calls**: **0** (deterministic zero-retraining re-evaluation over frozen Stage-1/Stage-2 cards and cached \`gpt-6.2-sol\` chatbot outputs)`,
    `- **Sealed Splits Touched**: None (\`kyoto\` dev and \`panama\` test excluded)`,
    '',
    '## Metric Definition',
    '',
    'For each frozen AFTER-transcript hotspot `h` (`T1`), adjacent turns on the **same topic** (stopping at section boundaries or topic shifts) form `T2` and `T3`. At depth `k`, only **novel BEFORE-reachable delta terms** (`SalientTerms(Tk) \\ Union_{j<k} SalientTerms(Tj) ∩ BEFORE`) count so repeating `T1` terms cannot game deeper turns. If the transcript shifts topics (no same-topic `Tk`), the hotspot remains eligible at depth `k`; otherwise the grounded item must also cover the incremental follow-up keywords.',
    '',
    '## Transcript Multi-Turn Thread Coverage',
    '',
    '| Case | Transcript Turns | Hotspots | Stayed On-Topic >=2 Turns (`Depth-2`) | Stayed On-Topic 3 Turns (`Depth-3`) | Mean `beforeDelta` Terms (`D2` / `D3`) |',
    '| --- | ---: | ---: | ---: | ---: | --- |',
  ];
  for (const c of report.caseThreadStats) {
    lines.push(
      `| ${c.name} (\`${c.key}\`) | ${c.turnCount} | ${c.hotspotCount} | ${c.depth2Count} (${Math.round((c.depth2Count / c.hotspotCount) * 100)}%) | ${c.depth3Count} (${Math.round((c.depth3Count / c.hotspotCount) * 100)}%) | ${c.meanD2DeltaTerms ?? '—'} / ${c.meanD3DeltaTerms ?? '—'} |`,
    );
  }
  lines.push('');

  const addTable = (title, sliceKey, scopeKey, gateKey, armOrder) => {
    lines.push(
      `### ${title} (\`${scopeKey}\`, \`${gateKey}\` gate)`,
      '',
      '| Arm | D1 wRec | D2 wRec | D3 wRec | D2 Retention | D3 Retention | D1 F1 | D2 F1 | D3 F1 | Multi-Turn D2 Survival |',
      '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    );
    const slice = report.slices[sliceKey];
    for (const armKey of armOrder) {
      const m = slice?.[armKey]?.[`${scopeKey}:${gateKey}`];
      if (!m) continue;
      const pct = (v) => (v == null ? '—' : `${(v * 100).toFixed(1)}%`);
      const fmt = (v) => (v == null ? '—' : v.toFixed(4));
      lines.push(
        `| ${armKey} | ${pct(m.depth1.weightedRecall)} | ${pct(m.depth2.weightedRecall)} | ${pct(m.depth3.weightedRecall)} | ${pct(m.retentionVsDepth1.depth2Weighted)} | ${pct(m.retentionVsDepth1.depth3Weighted)} | **${fmt(m.depth1.f1)}** | **${fmt(m.depth2.f1)}** | **${fmt(m.depth3.f1)}** | ${pct(m.multiTurnOnlySubset.depth2SurvivalGivenD1)} |`,
      );
    }
    lines.push('');
  };

  const trainOrder = [
    'stage1_pareto_knee',
    'dialectical:graph_only_purified',
    'dialectical:graph_only_linguistic',
    'dialectical:raw_retrieval',
    'dialectical:graph_plus_raw',
    'chatbot:long_context_default',
    'chatbot:long_context_matched4',
    'chatbot:hybrid_rag_matched4',
  ];
  const oodOrder = [
    'stage1_pareto_knee',
    'dialectical:graph_only_purified',
    'dialectical:graph_plus_raw',
    'dialectical:graph_only_linguistic',
    'dialectical:raw_retrieval',
    'chatbot:long_context_default',
    'chatbot:long_context_matched4',
    'chatbot:hybrid_rag_matched4',
  ];
  const laborOrder = [
    'stage1_pareto_knee',
    'dialectical:graph_only_purified',
    'dialectical:graph_only_linguistic',
    'dialectical:raw_retrieval',
    'dialectical:graph_plus_raw',
    'chatbot:long_context_default',
    'chatbot:long_context_matched4',
    'chatbot:hybrid_rag_matched4',
  ];

  addTable('Train-3 (Osage, EPA, Port St. Lucie — Beam LOFO / Control)', 'train3', 'full_with_citations', 'standard', trainOrder);
  addTable('Train-3 Strict Text-Only Fair Sensitivity Check', 'train3', 'text_only', 'standard', trainOrder);
  addTable('Cross-Domain Blind OOD (W3C AGWG, FDA PDUFA7 — Frozen Zero-Shot / Control)', 'blindOod2', 'full_with_citations', 'standard', oodOrder);
  addTable('Same-Domain Public-Sector Labor (Port St. Lucie, Spokane — 2-Fold CV / Control)', 'labor2', 'full_with_citations', 'standard', laborOrder);
  addTable('Multi-Turn Dense Subset (Osage, Port St. Lucie, W3C, Spokane)', 'multiturn4', 'full_with_citations', 'standard', trainOrder);

  lines.push('## Sample Extracted Multi-Turn Chains', '');
  for (const ex of report.sampleChains) {
    lines.push(
      `- **${ex.caseName} (\`${ex.id}\`, weight ${ex.weight})**: ${ex.label}`,
      `  - Depth-2 delta terms (${ex.depth2.beforeDeltaTerms.length}): \`${ex.depth2.beforeDeltaTerms.slice(0, 10).join(', ')}\``,
      ...(ex.depth3
        ? [
            `  - Depth-3 delta terms (${ex.depth3.beforeDeltaTerms.length}): \`${ex.depth3.beforeDeltaTerms.slice(0, 10).join(', ')}\``,
          ]
        : []),
    );
  }
  lines.push('');
  return lines.join('\n');
}

export async function runMultiTurnDepthEvaluation({
  outputDir = DEFAULT_OUT_DIR,
} = {}) {
  const manifest = await readJson(
    join(REPO_ROOT, 'dialectical-pipeline', 'training_materials', 'prepared', 'manifest.json'),
  );
  const manifestBySnap = new Map(
    manifest.cases.map((c) => [c.snapshot.snapshotId, c]),
  );

  // Load frozen Stage-1/Stage-2 artifacts
  const pool = await readJson(
    join(REPO_ROOT, 'outputs/dialectical-transcript-pilot-2026-11-29/retrain-budget-f1-topology/frozen-candidates.json'),
  );
  const trainRefs = await readJson(
    join(REPO_ROOT, 'outputs/dialectical-transcript-pilot-2026-11-29/retrain-budget-f1-topology/train-references.json'),
  );
  const covReport = await readJson(
    join(REPO_ROOT, 'dialectical-pipeline/artifacts/train-pareto-v2/coverage-report.json'),
  );
  const blindReport = await readJson(
    join(REPO_ROOT, 'dialectical-pipeline/artifacts/blind-ood-v2/blind-report.json'),
  );
  const sameReport = await readJson(
    join(REPO_ROOT, 'dialectical-pipeline/artifacts/same-domain-blind/same-domain-report.json'),
  );
  const chatbotReport = await readJson(
    join(REPO_ROOT, 'dialectical-pipeline/artifacts/chatbot-control/chatbot-control-report.json'),
  );

  const scopes = ['full_with_citations', 'text_only'];
  const gates = ['standard', 'strict'];

  const caseContexts = new Map();
  const caseThreadStats = [];
  const sampleChains = [];

  for (const meta of CASES) {
    const manifestRow = manifestBySnap.get(meta.snapshotId);
    const sealed = sealDialecticalSnapshot(manifestRow.snapshot);
    const transcript = await readFile(
      join(REPO_ROOT, 'dialectical-pipeline/chatbot-control-handoff/review-only/transcripts', `${meta.key}.txt`),
      'utf8',
    );
    const hotspotPayload = await readJson(
      join(REPO_ROOT, 'dialectical-pipeline/chatbot-control-handoff/data/hotspots', `${meta.key}.json`),
    );
    let hotspots = hotspotPayload.hotspots;
    if (['osage', 'epa', 'port'].includes(meta.key)) {
      const refWeights = new Map(
        trainRefs.bySnapshot[meta.snapshotId].hotspots.map((h) => [h.id, h.weight]),
      );
      hotspots = hotspots.map((h) => ({
        ...h,
        weight: refWeights.get(h.id) ?? h.weight,
      }));
    }

    const built = buildHotspotDepthChains({
      transcript,
      hotspots,
      beforeDocuments: sealed.documents,
    });
    caseContexts.set(meta.key, {
      meta,
      sealed,
      query: manifestRow.query,
      hotspots,
      chains: built.chains,
    });

    const d2 = built.chains.filter((c) => c.depth2);
    const d3 = built.chains.filter((c) => c.depth3);
    caseThreadStats.push({
      key: meta.key,
      name: meta.name,
      slice: meta.slice,
      turnCount: built.turnCount,
      hotspotCount: hotspots.length,
      depth2Count: d2.length,
      depth3Count: d3.length,
      meanD2DeltaTerms: mean(d2.map((c) => c.depth2.beforeDeltaTerms.length)),
      meanD3DeltaTerms: mean(d3.map((c) => c.depth3.beforeDeltaTerms.length)),
    });
    if (d2.length) {
      const ex = d3[0] ?? d2[0];
      sampleChains.push({ caseKey: meta.key, caseName: meta.name, ...ex });
    }
  }

  const allArmResults = [];
  const parityChecks = [];

  const evaluateEntry = ({ armKey, armLabel, meta, evalSource, ctx, points, assessments, hotspotMatches, expectedD1Weighted }) => {
    const evaluations = {};
    for (const scope of scopes) {
      for (const gate of gates) {
        evaluations[`${scope}:${gate}`] = scoreMultiTurnDepthRecall({
          points,
          hotspots: ctx.hotspots,
          chains: ctx.chains,
          assessments,
          hotspotMatches,
          sources: ctx.sealed.documents,
          scope,
          gate,
        });
      }
    }
    const d1Weighted = evaluations['full_with_citations:standard'].overall.depth1.weightedRecall;
    if (expectedD1Weighted != null) {
      const diff = Number(Math.abs(d1Weighted - expectedD1Weighted).toFixed(4));
      parityChecks.push({ armKey, evalSource, caseKey: meta.key, expectedD1Weighted: round4(expectedD1Weighted), observedD1Weighted: d1Weighted, diff });
      if (diff > 0.005) {
        throw new Error(
          `Depth-1 parity mismatch for ${armKey} (${evalSource}) on ${meta.key}: expected=${expectedD1Weighted}, observed=${d1Weighted}`,
        );
      }
    }
    allArmResults.push({ armKey, armLabel, evalSource, caseKey: meta.key, name: meta.name, slice: meta.slice, evaluations });
  };

  // 1. Evaluate Dialectical Arms + Stage-1 Pareto Knee across Train-3, Blind OOD, and Labor 2-Fold
  const freshTrainReviews = {
    osage: await readJson(join(REPO_ROOT, 'outputs/dialectical-transcript-pilot-2026-11-29/raw-graph-transcript-alignment/review-only/osage.json')),
    epa: await readJson(join(REPO_ROOT, 'outputs/dialectical-transcript-pilot-2026-11-29/raw-graph-transcript-alignment/review-only/epa.json')),
    port: await readJson(join(REPO_ROOT, 'outputs/dialectical-transcript-pilot-2026-11-29/raw-graph-transcript-alignment/review-only/port.json')),
  };
  const blindPayloads = {
    w3c: {
      graphPayload: await readJson(join(REPO_ROOT, 'dialectical-pipeline/artifacts/blind-ood-v2/graph-w3c.json')),
      pointScores: await readJson(join(REPO_ROOT, 'dialectical-pipeline/artifacts/blind-ood-v2/point-scores-w3c.json')),
    },
    fda: {
      graphPayload: await readJson(join(REPO_ROOT, 'dialectical-pipeline/artifacts/blind-ood-v2/graph-fda.json')),
      pointScores: await readJson(join(REPO_ROOT, 'dialectical-pipeline/artifacts/blind-ood-v2/point-scores-fda.json')),
    },
    spokane: {
      graphPayload: await readJson(join(REPO_ROOT, 'dialectical-pipeline/artifacts/same-domain-blind/graph-spokane.json')),
      pointScores: await readJson(join(REPO_ROOT, 'dialectical-pipeline/artifacts/same-domain-blind/point-scores-spokane.json')),
    },
  };

  // Stage-1 Pareto Knee upper bound across all 6 cases
  for (const meta of CASES) {
    const ctx = caseContexts.get(meta.key);
    let rawGraph, assessments, hotspotMatches, expectedWRec;
    if (['osage', 'epa', 'port'].includes(meta.key)) {
      rawGraph = pool.bySnapshot[meta.snapshotId].graph;
      assessments = freshTrainReviews[meta.key].assessments;
      hotspotMatches = freshTrainReviews[meta.key].hotspotMatches;
      expectedWRec = covReport.rawMacro.paretoBalancePoint.cases.find((c) => c.name === meta.name)?.weightedRecall;
    } else {
      rawGraph = blindPayloads[meta.key].graphPayload.graph;
      assessments = blindPayloads[meta.key].pointScores.assessments;
      hotspotMatches = blindPayloads[meta.key].pointScores.hotspotMatches;
      expectedWRec = meta.key === 'spokane'
        ? sameReport.group2PublicSectorLabor.stage1.find((x) => x.id === 'purify_0.22_pareto_knee')?.cases.find((c) => c.name === 'Spokane')?.weightedRecall
        : blindReport.stage1RawGraphSweep.find((x) => x.id === 'purify_0.22_pareto_knee')?.cases.find((c) => c.name === meta.name)?.weightedRecall;
    }
    const substantive = rawGraph.propositions.filter((p) => isSubstantiveProposition(p.text));
    const purified = purifyDialecticalPropositions(substantive, { dedupThreshold: 0.22 }).kept;
    const points = purified.map((p) => ({
      id: `node:${p.id}`,
      cardId: `node:${p.id}`,
      text: p.text,
      anchors: p.anchors,
    }));
    evaluateEntry({
      armKey: 'stage1_pareto_knee',
      armLabel: 'Stage-1 Pareto Knee (`purify_0.22`)',
      meta,
      evalSource: meta.slice.startsWith('train_') ? 'train3' : meta.slice === 'blind_ood' ? 'blindOod2' : 'labor2',
      ctx,
      points,
      assessments,
      hotspotMatches,
      expectedD1Weighted: expectedWRec,
    });
  }

  // Stage-2 Train-3 LOFO dialectical arms
  for (const [armId, cfg] of Object.entries(DIALECTICAL_ARM_CONFIGS)) {
    const lofoCases = covReport.arms[armId]?.beam?.lofo?.cases ?? [];
    for (const meta of CASES.filter((c) => ['osage', 'epa', 'port'].includes(c.key))) {
      const ctx = caseContexts.get(meta.key);
      const row = pool.bySnapshot[meta.snapshotId];
      const baseGraph = cfg.useLinguisticAmbiguity
        ? {
            ...row.graph,
            propositions: row.graph.propositions.map((p) => ({
              ...p,
              status: classifyPropositionAmbiguity(p.text),
            })),
          }
        : row.graph;
      const candidates = await prepareDialecticalBundles(baseGraph, {
        query: row.query,
        budgets: row.prep.budgets,
        allowSparse: true,
        ...cfg.prepareOptions,
      });
      const ref = buildTrainReference({
        row,
        candidates,
        freshReview: freshTrainReviews[meta.key],
        historicalRef: trainRefs.bySnapshot[meta.snapshotId],
      });
      const savedCase = lofoCases.find((c) => c.snapshotId === meta.snapshotId);
      const selectedBundles = savedCase.bundleIds.map((bid) =>
        candidates.bundles.find((b) => b.id === bid),
      );
      const points = [];
      const seen = new Set();
      for (const b of selectedBundles) {
        for (const p of b.card.displayedPoints) {
          if (seen.has(p.id)) continue;
          seen.add(p.id);
          points.push(p);
        }
      }
      evaluateEntry({
        armKey: `dialectical:${armId}`,
        armLabel: cfg.label,
        meta,
        evalSource: 'train3_lofo',
        ctx,
        points,
        assessments: ref.assessments,
        hotspotMatches: ref.hotspotMatches,
        expectedD1Weighted: savedCase.weightedRecall,
      });
    }
  }

  // Stage-2 Blind OOD (W3C, FDA) dialectical arms
  for (const [armId, cfg] of Object.entries(DIALECTICAL_ARM_CONFIGS)) {
    const savedCases = blindReport.stage2Arms[armId]?.beam?.cases ?? [];
    for (const meta of CASES.filter((c) => ['w3c', 'fda'].includes(c.key))) {
      const ctx = caseContexts.get(meta.key);
      const { graphPayload, pointScores } = blindPayloads[meta.key];
      const g = graphPayload.graph;
      const candidates = await prepareDialecticalBundles(g, {
        query: graphPayload.query,
        budgets: graphPayload.budgets,
        allowSparse: true,
        ...cfg.prepareOptions,
      });
      const ref = buildNewCaseReference({ graph: g, candidates, pointScores });
      const savedCase = savedCases.find((c) => c.snapshotId === meta.snapshotId);
      const points = [];
      const seen = new Set();
      for (const bid of savedCase.bundleIds) {
        const b = candidates.bundles.find((x) => x.id === bid);
        for (const p of b.card.displayedPoints) {
          if (seen.has(p.id)) continue;
          seen.add(p.id);
          points.push(p);
        }
      }
      evaluateEntry({
        armKey: `dialectical:${armId}`,
        armLabel: cfg.label,
        meta,
        evalSource: 'blind_ood_zeroshot',
        ctx,
        points,
        assessments: ref.assessments,
        hotspotMatches: ref.hotspotMatches,
        expectedD1Weighted: savedCase.weightedRecall,
      });
    }
  }

  // Stage-2 Same-Domain Labor 2-Fold CV (Port & Spokane) dialectical arms
  for (const [armId, cfg] of Object.entries(DIALECTICAL_ARM_CONFIGS)) {
    const cvCases =
      sameReport.group2PublicSectorLabor.stage2[armId]?.withinDomain2FoldCv?.beam?.cases ?? [];
    for (const meta of CASES.filter((c) => ['port', 'spokane'].includes(c.key))) {
      const ctx = caseContexts.get(meta.key);
      const savedCase = cvCases.find((c) => c.snapshotId === meta.snapshotId);
      if (!savedCase) continue;
      let candidates, ref;
      if (meta.key === 'port') {
        const row = pool.bySnapshot[meta.snapshotId];
        const baseGraph = {
          ...row.graph,
          propositions: row.graph.propositions.map((p) => ({
            ...p,
            status: classifyPropositionAmbiguity(p.text),
          })),
        };
        candidates = await prepareDialecticalBundles(baseGraph, {
          query: row.query,
          budgets: row.prep.budgets,
          allowSparse: true,
          ...cfg.prepareOptions,
        });
        ref = buildTrainReference({
          row,
          candidates,
          freshReview: freshTrainReviews.port,
          historicalRef: trainRefs.bySnapshot[meta.snapshotId],
        });
      } else {
        const { graphPayload, pointScores } = blindPayloads.spokane;
        candidates = await prepareDialecticalBundles(graphPayload.graph, {
          query: graphPayload.query,
          budgets: graphPayload.budgets,
          allowSparse: true,
          ...cfg.prepareOptions,
        });
        ref = buildNewCaseReference({ graph: graphPayload.graph, candidates, pointScores });
      }
      const points = [];
      const seen = new Set();
      for (const bid of savedCase.bundleIds) {
        const b = candidates.bundles.find((x) => x.id === bid);
        for (const p of b.card.displayedPoints) {
          if (seen.has(p.id)) continue;
          seen.add(p.id);
          points.push(p);
        }
      }
      evaluateEntry({
        armKey: `dialectical:${armId}`,
        armLabel: cfg.label,
        meta,
        evalSource: 'labor_2fold_cv',
        ctx,
        points,
        assessments: ref.assessments,
        hotspotMatches: ref.hotspotMatches,
        expectedD1Weighted: savedCase.weightedRecall,
      });
    }
  }

  // 2. Evaluate all 3 General Chatbot Control Arms across all 6 cases
  for (const meta of CASES) {
    const ctx = caseContexts.get(meta.key);
    const pointScores = await readJson(
      join(REPO_ROOT, 'dialectical-pipeline/artifacts/chatbot-control/point-scores', `${meta.key}.json`),
    );
    for (const profile of CHATBOT_PROFILES) {
      const gen = await readJson(
        join(REPO_ROOT, 'dialectical-pipeline/artifacts/chatbot-control/generations', profile.id, `${meta.key}.json`),
      );
      const prefix = `${profile.id}:`;
      const assessments = pointScores.assessments
        .filter(({ id }) => id.startsWith(prefix))
        .map((r) => ({ ...r, id: r.id.slice(prefix.length) }));
      const hotspotMatches = pointScores.hotspotMatches
        .filter(({ atomId }) => atomId.startsWith(prefix))
        .map((r) => ({ ...r, atomId: r.atomId.slice(prefix.length) }));
      const savedCase = chatbotReport.results.find(
        (r) => r.caseKey === meta.key && r.profileId === profile.id,
      );
      evaluateEntry({
        armKey: `chatbot:${profile.id}`,
        armLabel: profile.label,
        meta,
        evalSource: 'chatbot_control',
        ctx,
        points: gen.points ?? [],
        assessments,
        hotspotMatches,
        expectedD1Weighted: savedCase?.weightedRecall,
      });
    }
  }

  // Aggregate slices cleanly
  const sliceFilters = {
    train3: (r) =>
      ['osage', 'epa', 'port'].includes(r.caseKey) &&
      r.evalSource !== 'labor_2fold_cv',
    blindOod2: (r) => ['w3c', 'fda'].includes(r.caseKey),
    labor2: (r) =>
      ['port', 'spokane'].includes(r.caseKey) &&
      (r.evalSource === 'labor_2fold_cv' ||
        r.evalSource === 'chatbot_control' ||
        r.evalSource === 'labor2' ||
        r.evalSource === 'train3'),
    multiturn4: (r) =>
      ['osage', 'port', 'w3c', 'spokane'].includes(r.caseKey) &&
      !(r.caseKey === 'port' && r.evalSource === 'labor_2fold_cv'),
    all6Combined: (r) =>
      !(r.caseKey === 'port' && r.evalSource === 'labor_2fold_cv'),
  };

  const slices = {};
  for (const [sliceKey, pred] of Object.entries(sliceFilters)) {
    const subset = allArmResults.filter(pred);
    const armKeys = [...new Set(subset.map((r) => r.armKey))];
    slices[sliceKey] = {};
    for (const armKey of armKeys) {
      const armRows = subset.filter((r) => r.armKey === armKey);
      slices[sliceKey][armKey] = {};
      for (const scope of scopes) {
        for (const gate of gates) {
          slices[sliceKey][armKey][`${scope}:${gate}`] = aggregateArmRows(
            armRows,
            scope,
            gate,
          );
        }
      }
    }
  }

  const report = {
    experiment: 'multiturn-followup-depth-recall',
    generatedAt: new Date().toISOString(),
    zeroRetraining: true,
    llmCalls: 0,
    sealedSplitsUntouched: ['dev (kyoto)', 'test (panama)'],
    parityMaxDiff: Math.max(...parityChecks.map((p) => p.diff), 0),
    parityChecksCount: parityChecks.length,
    caseThreadStats,
    sampleChains,
    slices,
    perCaseResults: allArmResults,
  };

  await mkdir(outputDir, { recursive: true });
  await writeFile(
    join(outputDir, 'multiturn-depth-report.json'),
    JSON.stringify(report, null, 2) + '\n',
    'utf8',
  );
  await writeFile(
    join(outputDir, 'multiturn-depth-summary.md'),
    renderSummaryMarkdown(report) + '\n',
    'utf8',
  );
  return report;
}

export async function main() {
  const { values } = parseArgs({
    options: {
      'output-dir': { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) {
    console.log(
      'node --import tsx dialectical-pipeline/experiments/multiturn-depth/run-multiturn-depth-eval.mjs [--output-dir DIR]',
    );
    return;
  }
  const report = await runMultiTurnDepthEvaluation({
    outputDir: values['output-dir']
      ? resolve(REPO_ROOT, values['output-dir'])
      : DEFAULT_OUT_DIR,
  });
  console.log(
    JSON.stringify(
      {
        parityChecksCount: report.parityChecksCount,
        parityMaxDiff: report.parityMaxDiff,
        caseThreadStats: report.caseThreadStats,
        slices: Object.fromEntries(
          Object.entries(report.slices).map(([sk, sv]) => [
            sk,
            Object.fromEntries(
              Object.entries(sv).map(([ak, av]) => [
                ak,
                av['full_with_citations:standard'],
              ]),
            ),
          ]),
        ),
      },
      null,
      2,
    ),
  );
}

await runCli(import.meta.url, main);
