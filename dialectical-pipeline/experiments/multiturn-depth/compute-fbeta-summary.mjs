/**
 * Compute F_0.5@D2, F_1@D2, and F_2@D2 metrics (plus Ours / GPT-6.2-Sol F2 ratios)
 * from dialectical-pipeline/artifacts/multiturn-depth/multiturn-depth-report.json.
 *
 * Reports both:
 *  - macroPR: F_beta evaluated at slice macro-averaged (Precision, weightedRecall)
 *  - perCaseMacro: macro mean of per-case F_beta(P_c, R_c), matching slice.f1 at beta = 1
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '..', '..', '..');
const REPORT_PATH = join(
  REPO_ROOT,
  'dialectical-pipeline',
  'artifacts',
  'multiturn-depth',
  'multiturn-depth-report.json',
);
const OUT_JSON = join(
  REPO_ROOT,
  'dialectical-pipeline',
  'artifacts',
  'multiturn-depth',
  'fbeta-depth2-summary.json',
);
const OUT_MD = join(
  REPO_ROOT,
  'dialectical-pipeline',
  'artifacts',
  'multiturn-depth',
  'fbeta-depth2-summary.md',
);

const GATE_KEY = 'full_with_citations:standard';
const SLICE_KEYS = ['labor2', 'blindOod2', 'all6Combined'];
const SLICE_CASE_KEYS = {
  labor2: new Set(['port', 'spokane']),
  blindOod2: new Set(['w3c', 'fda']),
  all6Combined: new Set(['osage', 'epa', 'port', 'w3c', 'fda', 'spokane']),
};
const ARMS = [
  'stage1_pareto_knee',
  'chatbot:long_context_default',
  'chatbot:long_context_matched4',
  'chatbot:hybrid_rag_matched4',
  'dialectical:raw_retrieval',
  'dialectical:graph_only_purified',
];

const r4 = (v) => Number(Number(v).toFixed(4));
const r2 = (v) => Number(Number(v).toFixed(2));

function fBeta(precision, recall, beta) {
  const b2 = beta * beta;
  const denom = b2 * precision + recall;
  return denom > 0 ? ((1 + b2) * precision * recall) / denom : 0;
}

function selectPerCaseRows(perCaseResults, armKey, sliceKey) {
  const allowed = SLICE_CASE_KEYS[sliceKey];
  const byCase = new Map();
  for (const row of perCaseResults) {
    if (row.armKey !== armKey || !allowed.has(row.caseKey)) continue;
    const prev = byCase.get(row.caseKey);
    const preferLabor = sliceKey === 'labor2' && row.evalSource === 'labor2';
    const preferAll6 = sliceKey !== 'labor2' && row.evalSource !== 'labor2';
    if (!prev || preferLabor || preferAll6) {
      byCase.set(row.caseKey, row);
    }
  }
  return [...byCase.values()];
}

const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8'));
const summary = {
  sourceReport: 'dialectical-pipeline/artifacts/multiturn-depth/multiturn-depth-report.json',
  gateKey: GATE_KEY,
  slices: {},
  ratiosOursOverChatbotLongContext: { macroPR: {}, perCaseMacro: {} },
};

for (const sliceKey of SLICE_KEYS) {
  const sliceNode = report.slices[sliceKey];
  summary.slices[sliceKey] = {};
  for (const armKey of ARMS) {
    const sliceDepth2 = sliceNode?.[armKey]?.[GATE_KEY]?.depth2;
    if (!sliceDepth2) continue;

    const pMacro = sliceDepth2.precision;
    const rMacro = sliceDepth2.weightedRecall;
    const macroPR = {
      precision: pMacro,
      weightedRecall: rMacro,
      f0_5: r4(fBeta(pMacro, rMacro, 0.5)),
      f1: r4(fBeta(pMacro, rMacro, 1.0)),
      f2: r4(fBeta(pMacro, rMacro, 2.0)),
    };

    const caseRows = selectPerCaseRows(report.perCaseResults, armKey, sliceKey);
    const n = caseRows.length || 1;
    let sum05 = 0;
    let sum1 = 0;
    let sum2 = 0;
    for (const row of caseRows) {
      const d2 = row.evaluations[GATE_KEY].overall.depth2;
      sum05 += fBeta(d2.precision, d2.weightedRecall, 0.5);
      sum1 += d2.f1;
      sum2 += fBeta(d2.precision, d2.weightedRecall, 2.0);
    }
    const perCaseMacro = {
      cases: caseRows.length,
      f0_5: r4(sum05 / n),
      f1: r4(sum1 / n),
      f2: r4(sum2 / n),
      reportedSliceF1: sliceDepth2.f1,
    };

    summary.slices[sliceKey][armKey] = { macroPR, perCaseMacro };
  }

  const ours = summary.slices[sliceKey]['dialectical:graph_only_purified'];
  const gpt = summary.slices[sliceKey]['chatbot:long_context_default'];
  if (ours && gpt) {
    summary.ratiosOursOverChatbotLongContext.macroPR[sliceKey] =
      gpt.macroPR.f2 > 0 ? r2(ours.macroPR.f2 / gpt.macroPR.f2) : null;
    summary.ratiosOursOverChatbotLongContext.perCaseMacro[sliceKey] =
      gpt.perCaseMacro.f2 > 0 ? r2(ours.perCaseMacro.f2 / gpt.perCaseMacro.f2) : null;
  }
}

const macroVals = Object.values(summary.ratiosOursOverChatbotLongContext.macroPR);
const perCaseVals = Object.values(summary.ratiosOursOverChatbotLongContext.perCaseMacro);
summary.ratiosOursOverChatbotLongContext.macroPRRange = `${Math.min(...macroVals).toFixed(2)}x-${Math.max(...macroVals).toFixed(2)}x`;
summary.ratiosOursOverChatbotLongContext.perCaseMacroRange = `${Math.min(...perCaseVals).toFixed(2)}x-${Math.max(...perCaseVals).toFixed(2)}x`;

const mdLines = [
  '# Multi-Turn Depth-2 F-beta (F0.5@D2, F1@D2, F2@D2) Summary',
  '',
  '- Source: `dialectical-pipeline/artifacts/multiturn-depth/multiturn-depth-report.json` (`full_with_citations:standard`)',
  '- Formula: `F_beta(P, R) = (1 + beta^2) * P * R / (beta^2 * P + R)` at Depth 2 (`weightedRecall`, `precision`)',
  `- \`Ours / GPT-6.2-Sol (long_context_default)\` F2@D2 ratio range: **${summary.ratiosOursOverChatbotLongContext.macroPRRange}** (macro-PR) | **${summary.ratiosOursOverChatbotLongContext.perCaseMacroRange}** (per-case macro average)`,
  '',
];

for (const sliceKey of SLICE_KEYS) {
  mdLines.push(
    `## Slice: \`${sliceKey}\``,
    '',
    '| Arm | Prec (D2) | wRec (D2) | Macro-PR F0.5@D2 | Macro-PR F1@D2 | Macro-PR F2@D2 | Per-Case F0.5@D2 | Per-Case F1@D2 (Report) | Per-Case F2@D2 |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  );
  for (const armKey of ARMS) {
    const entry = summary.slices[sliceKey][armKey];
    if (!entry) continue;
    const { macroPR: m, perCaseMacro: p } = entry;
    mdLines.push(
      `| \`${armKey}\` | ${m.precision.toFixed(4)} | ${m.weightedRecall.toFixed(4)} | ${m.f0_5.toFixed(4)} | ${m.f1.toFixed(4)} | ${m.f2.toFixed(4)} | ${p.f0_5.toFixed(4)} | ${p.f1.toFixed(4)} | ${p.f2.toFixed(4)} |`,
    );
  }
  mdLines.push('');
}

writeFileSync(OUT_JSON, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
writeFileSync(OUT_MD, `${mdLines.join('\n')}\n`, 'utf8');
console.log(JSON.stringify(summary.ratiosOursOverChatbotLongContext, null, 2));
