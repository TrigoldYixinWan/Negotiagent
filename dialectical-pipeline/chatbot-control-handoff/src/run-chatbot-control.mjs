import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { runCli } from './core/cli.mjs';
import { sealDialecticalSnapshot } from './core/dialectical-graph.mjs';
import {
  dialecticalFixture,
  fixtureEmbed,
  fixtureGenerate,
  fixtureReference,
} from './core/fixture.mjs';
import { runNegotiationChatbot } from './core/negotiation-chatbot-baselines.mjs';
import { scorePreparationDiagnostics } from './core/negotiation-prep-replay.mjs';
import {
  extractTranscriptHotspots,
  scoreAnchoredPointsAgainstHotspots,
} from './core/point-scorer.mjs';
import { resolveChatbotControlProfiles } from './prompts.mjs';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
export const BUNDLE_ROOT = resolve(SCRIPT_DIR, '..');

const DEFAULT_MANIFEST = join(BUNDLE_ROOT, 'data', 'manifest-6-cases.json');
const DEFAULT_BENCHMARKS = join(
  BUNDLE_ROOT,
  'data',
  'dialectical-benchmarks.json',
);
const DEFAULT_OUTPUT_DIR = join(BUNDLE_ROOT, 'results');
const DEFAULT_ADAPTER = join(
  BUNDLE_ROOT,
  'src',
  'adapters',
  'codex-generation-adapter.mjs',
);

export const SEALED_CASE_TOKENS = new Set([
  'kyoto',
  'panama',
  'unfccc-cop3-public-before-1997-12-01',
  'unfccc-kyoto-protocol-negotiations-1997',
  'panama-canal-us-policy-side-before-1977-03-13',
  'panama-canal-treaty-negotiations-1977',
]);

export const CHATBOT_CONTROL_CASES = [
  {
    key: 'osage',
    name: 'Osage',
    slice: 'train_federal',
    snapshotId: 'bia-osage-minerals-public-before-2013-03-13',
    hotspotsPath: join(BUNDLE_ROOT, 'data', 'hotspots', 'osage.json'),
    transcriptPath: join(BUNDLE_ROOT, 'review-only', 'transcripts', 'osage.txt'),
  },
  {
    key: 'epa',
    name: 'EPA',
    slice: 'train_federal',
    snapshotId: 'epa-cdr-public-before-2017-09-13',
    hotspotsPath: join(BUNDLE_ROOT, 'data', 'hotspots', 'epa.json'),
    transcriptPath: join(BUNDLE_ROOT, 'review-only', 'transcripts', 'epa.txt'),
  },
  {
    key: 'port',
    name: 'Port St. Lucie',
    slice: 'train_labor',
    snapshotId: 'port-st-lucie-local298-public-before-2026-02-02',
    hotspotsPath: join(BUNDLE_ROOT, 'data', 'hotspots', 'port.json'),
    transcriptPath: join(BUNDLE_ROOT, 'review-only', 'transcripts', 'port.txt'),
  },
  {
    key: 'w3c',
    name: 'W3C AGWG',
    slice: 'blind_ood',
    snapshotId: 'w3c-agwg-public-2024-09-24-before',
    hotspotsPath: join(BUNDLE_ROOT, 'data', 'hotspots', 'w3c.json'),
    transcriptPath: join(BUNDLE_ROOT, 'review-only', 'transcripts', 'w3c.txt'),
  },
  {
    key: 'fda',
    name: 'FDA PDUFA7',
    slice: 'blind_ood',
    snapshotId: 'fda-pdufa7-finance-before-2021-01-27',
    hotspotsPath: join(BUNDLE_ROOT, 'data', 'hotspots', 'fda.json'),
    transcriptPath: join(BUNDLE_ROOT, 'review-only', 'transcripts', 'fda.txt'),
  },
  {
    key: 'spokane',
    name: 'Spokane',
    slice: 'same_domain_labor',
    snapshotId: 'spokane-county-master-coalition-before-2022-03-30',
    hotspotsPath: join(BUNDLE_ROOT, 'data', 'hotspots', 'spokane.json'),
    transcriptPath: join(
      BUNDLE_ROOT,
      'review-only',
      'transcripts',
      'spokane.txt',
    ),
  },
];

const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));
const writeJson = async (path, value) => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(value, null, 2) + '\n', 'utf8');
};
const sha256 = (value) =>
  createHash('sha256')
    .update(typeof value === 'string' ? value : JSON.stringify(value))
    .digest('hex');
const round4 = (n) => (n == null ? null : Number(n.toFixed(4)));
const mean = (values) => {
  const valid = values.filter(
    (v) => typeof v === 'number' && Number.isFinite(v),
  );
  return valid.length
    ? round4(valid.reduce((acc, v) => acc + v, 0) / valid.length)
    : null;
};

export function resolveSelectedCases(requestedKeys) {
  if (!requestedKeys?.length) return CHATBOT_CONTROL_CASES;
  const byKey = new Map(CHATBOT_CONTROL_CASES.map((row) => [row.key, row]));
  return requestedKeys.map((token) => {
    const normalized = token.trim().toLowerCase();
    if (SEALED_CASE_TOKENS.has(normalized)) {
      throw new Error(
        `Refusing sealed split "${token}". Kyoto (dev) and Panama (test) must remain strictly untouched.`,
      );
    }
    const found = byKey.get(normalized);
    if (!found) {
      throw new Error(
        `Unknown case "${token}". Allowed cases: ${CHATBOT_CONTROL_CASES.map(({ key }) => key).join(', ')}.`,
      );
    }
    return found;
  });
}

async function mapConcurrent(items, workers, fn) {
  const results = Array.from({ length: items.length });
  let cursor = 0;
  let failure;
  await Promise.all(
    Array.from({ length: Math.min(workers, items.length || 1) }, async () => {
      while (!failure && cursor < items.length) {
        const index = cursor++;
        try {
          results[index] = await fn(items[index], index);
        } catch (error) {
          failure ??= error;
        }
      }
    }),
  );
  if (failure) throw failure;
  return results;
}

async function runChatbotWithRetries({
  profile,
  sealed,
  query,
  model,
  generate,
  embed,
  retries,
}) {
  const retryableStatuses = new Set([
    'invalid_output',
    'adapter_error',
    'timeout',
  ]);
  let lastResult;
  for (let attempt = 0; attempt <= retries; attempt++) {
    lastResult = await runNegotiationChatbot({
      mode: profile.mode,
      sealed,
      query,
      model,
      generate,
      embed,
      allowSparse: Boolean(profile.allowSparse),
      maxInput: profile.maxInput,
      maxOutputTokens: profile.maxOutputTokens,
      maxDisplayBytes: profile.maxDisplayBytes,
      maxSources: profile.maxSources,
      timeoutMs: profile.timeoutMs,
      guidance: profile.guidance,
    });
    if (!retryableStatuses.has(lastResult.status)) {
      return { ...lastResult, attempts: attempt + 1 };
    }
  }
  return { ...lastResult, attempts: retries + 1 };
}

function ungroundedSemanticDiagnostic({
  points,
  hotspots,
  assessments,
  hotspotMatches,
}) {
  if (!hotspots.length) return null;
  const ratingById = new Map(assessments.map((row) => [row.id, row]));
  const weightById = new Map(hotspots.map((row) => [row.id, row.weight]));
  const totalWeight = hotspots.reduce((sum, { weight }) => sum + weight, 0) || 1;
  const matchedAny = new Set();
  const matchedWithRating = new Set();
  for (const match of hotspotMatches) {
    matchedAny.add(match.hotspotId);
    if (ratingById.get(match.atomId)?.grounded !== undefined) {
      matchedWithRating.add(match.hotspotId);
    }
  }
  let weightedCredit = 0;
  for (const hotspotId of matchedAny) {
    weightedCredit += weightById.get(hotspotId) ?? 0;
  }
  const plainRecall = matchedAny.size / hotspots.length;
  const weightedRecall = weightedCredit / totalWeight;
  const precision = points.length
    ? Math.min(points.length, matchedAny.size) / points.length
    : 0;
  const f1 =
    precision + weightedRecall
      ? (2 * precision * weightedRecall) / (precision + weightedRecall)
      : 0;
  return {
    matchedHotspots: matchedAny.size,
    scoredHotspotCount: matchedWithRating.size,
    plainRecall: round4(plainRecall),
    weightedRecall: round4(weightedRecall),
    precision: round4(precision),
    f1: round4(f1),
  };
}

function evaluateProfileCase({
  caseMeta,
  profile,
  generation,
  sealed,
  hotspots,
  pointScore,
}) {
  const prefix = `${profile.id}:`;
  const assessments = (pointScore.assessments ?? [])
    .filter(({ id }) => id.startsWith(prefix))
    .map((row) => ({ ...row, id: row.id.slice(prefix.length) }));
  const hotspotMatches = (pointScore.hotspotMatches ?? [])
    .filter(({ atomId }) => atomId.startsWith(prefix))
    .map((row) => ({ ...row, atomId: row.atomId.slice(prefix.length) }));

  const points = (generation.points ?? []).map((point) => ({
    ...point,
    anchors: point.anchors ?? [],
  }));
  const diagnostics = scorePreparationDiagnostics({
    points,
    content: generation.content ?? '',
    sources: sealed.documents,
    reference: {
      hotspots,
      assessments,
      hotspotMatches,
    },
    hotspotScope: 'substantive',
  });
  const cov = diagnostics.hotspotCoverage;
  const ungroundedDiag = ungroundedSemanticDiagnostic({
    points,
    hotspots,
    assessments,
    hotspotMatches,
  });
  const matched = cov?.matched ?? 0;
  const referenceCount = cov?.referenceCount ?? hotspots.length;
  return {
    caseKey: caseMeta.key,
    name: caseMeta.name,
    slice: caseMeta.slice,
    snapshotId: caseMeta.snapshotId,
    profileId: profile.id,
    mode: profile.mode,
    status: generation.status,
    attempts: generation.attempts ?? 1,
    inputSize: generation.inputSize ?? null,
    sourceCount: generation.sourceIds?.length ?? 0,
    omittedPoints: generation.omittedPoints ?? 0,
    points: points.length,
    groundedPoints: diagnostics.effectiveResponse.faithfulness.passed,
    actionablePoints: diagnostics.effectiveResponse.actionableSpecificity.passed,
    invalidCitations: points.reduce((s, p) => s + (p.invalidCitations ?? 0), 0),
    ambiguousCitations: points.reduce(
      (s, p) => s + (p.ambiguousCitations ?? 0),
      0,
    ),
    invalidPoints: diagnostics.citationDiagnostics.invalidPoints,
    ambiguousPoints: diagnostics.citationDiagnostics.ambiguousPoints,
    matchedHotspots: matched,
    referenceHotspots: referenceCount,
    plainRecall: referenceCount ? round4(matched / referenceCount) : 0,
    weightedRecall: round4(cov?.weightedRecall ?? 0),
    precision: round4(cov?.precision ?? 0),
    f1: round4(cov?.f1 ?? 0),
    cardPrecision: round4(cov?.cardPrecision ?? 0),
    cardF1: round4(cov?.cardF1 ?? 0),
    faithfulness: round4(diagnostics.effectiveResponse.faithfulness.rate),
    actionableSpecificity: round4(
      diagnostics.effectiveResponse.actionableSpecificity.rate,
    ),
    misleadingNoiseRate: round4(diagnostics.cognitiveOverhead.misleadingNoiseRate),
    displayTextBytes: diagnostics.cognitiveOverhead.displayTextBytes,
    verificationUnits: diagnostics.cognitiveOverhead.verificationUnits,
    documentHops: diagnostics.cognitiveOverhead.documentHops,
    distinctEvidenceSpans: diagnostics.cognitiveOverhead.distinctEvidenceSpans,
    semanticWithoutGroundingCheck: ungroundedDiag,
  };
}

function summarizeRows(rows) {
  return {
    caseCount: rows.length,
    completedCount: rows.filter(
      (r) => r.status === 'completed' || r.status === 'display_budget_limited',
    ).length,
    points: mean(rows.map((r) => r.points)),
    sources: mean(rows.map((r) => r.sourceCount)),
    displayTextBytes: mean(rows.map((r) => r.displayTextBytes)),
    plainRecall: mean(rows.map((r) => r.plainRecall)),
    weightedRecall: mean(rows.map((r) => r.weightedRecall)),
    precision: mean(rows.map((r) => r.precision)),
    f1: mean(rows.map((r) => r.f1)),
    faithfulness: mean(rows.map((r) => r.faithfulness)),
    actionableSpecificity: mean(rows.map((r) => r.actionableSpecificity)),
    documentHops: mean(rows.map((r) => r.documentHops)),
    verificationUnits: mean(rows.map((r) => r.verificationUnits)),
    invalidCitationsTotal: rows.reduce((s, r) => s + r.invalidCitations, 0),
    ambiguousCitationsTotal: rows.reduce((s, r) => s + r.ambiguousCitations, 0),
    semanticWithoutGroundingF1: mean(
      rows.map((r) => r.semanticWithoutGroundingCheck?.f1),
    ),
    semanticWithoutGroundingWeightedRecall: mean(
      rows.map((r) => r.semanticWithoutGroundingCheck?.weightedRecall),
    ),
  };
}

const fmt = (v, digits = 4) =>
  v == null ? '—' : Number(v).toFixed(digits);
const pct = (v) => (v == null ? '—' : `${(Number(v) * 100).toFixed(1)}%`);

function comparisonTable(title, rows) {
  const lines = [
    `### ${title}`,
    '',
    '| Arm | Pts/Cards | Bytes | Plain Rec | Weighted Rec | Precision | F1 | Faithfulness | Actionable |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];
  for (const row of rows) {
    lines.push(
      `| ${row.label} | ${row.units ?? '—'} | ${row.bytes ?? '—'} | ${pct(row.plainRecall)} | ${pct(row.weightedRecall)} | ${fmt(row.precision)} | **${fmt(row.f1)}** | ${fmt(row.faithfulness)} | ${fmt(row.actionable)} |`,
    );
  }
  lines.push('');
  return lines.join('\n');
}

function renderSummaryMarkdown(report) {
  const lines = [
    '# General Chatbot Control-Group Experiment Report',
    '',
    `- **Generated At**: ${report.generatedAt}`,
    `- **Generator Model**: \`${report.model}\``,
    `- **Independent Transcript Scorer Model**: \`${report.scorerModel}\``,
    `- **Hotspot Source**: \`${report.hotspotSource}\``,
    `- **Cases Evaluated**: ${report.cases.map((c) => `${c.name} (\`${c.key}\`, ${c.hotspotsCount} hotspots)`).join(', ')}`,
    `- **Sealed Splits Touched**: None (\`kyoto\` dev and \`panama\` test excluded and hard-blocked)`,
    '',
    '## Experiment Setup',
    '',
    'Each general chatbot profile receives the exact same sealed BEFORE documents and preparation goal used by the dialectical pipeline (`src/core/negotiation-chatbot-baselines.mjs`), and is graded against the same independently extracted AFTER-transcript hotspots under `scoreAnchoredPointsAgainstHotspots` + `scorePreparationDiagnostics`.',
    '',
    '| Profile ID | Mode | Prompt & Budget Parity Design |',
    '| --- | --- | --- |',
  ];
  for (const p of report.profiles) {
    lines.push(`| \`${p.id}\` | \`${p.mode}\` | ${p.label} |`);
  }
  lines.push('');

  const addSliceTable = (sliceKey, title, extraDialecticRows = []) => {
    const profileRows = report.profiles.map((p) => {
      const m = report.summaryByProfile[p.id]?.slices?.[sliceKey];
      return {
        label: `Chatbot \`${p.id}\``,
        units: m?.points != null ? Number(m.points).toFixed(2) : '—',
        bytes: m?.displayTextBytes != null ? Math.round(m.displayTextBytes) : '—',
        plainRecall: m?.plainRecall,
        weightedRecall: m?.weightedRecall,
        precision: m?.precision,
        f1: m?.f1,
        faithfulness: m?.faithfulness,
        actionable: m?.actionableSpecificity,
      };
    });
    lines.push(comparisonTable(title, [...profileRows, ...extraDialecticRows]));
  };

  const b = report.dialecticalBenchmarks ?? {};
  addSliceTable('all6', 'Overall Macro (All 6 Non-Sealed Cases)');

  if (report.cases.some((c) => c.slice.startsWith('train_'))) {
    const extra = [];
    if (b.train3?.graph_only_purified_beam_lofo) {
      const g = b.train3.graph_only_purified_beam_lofo;
      extra.push({
        label: 'Dialectical `graph_only_purified` (Beam LOFO)',
        units: g.cards,
        bytes: Math.round(g.briefBytes),
        plainRecall: g.plainRecall,
        weightedRecall: g.weightedRecall,
        precision: g.precision,
        f1: g.f1,
        faithfulness: g.faithfulness,
        actionable: null,
      });
    }
    if (b.train3?.raw_retrieval_beam_lofo) {
      const r = b.train3.raw_retrieval_beam_lofo;
      extra.push({
        label: 'Dialectical `raw_retrieval` (Beam LOFO)',
        units: r.cards,
        bytes: Math.round(r.briefBytes),
        plainRecall: r.plainRecall,
        weightedRecall: r.weightedRecall,
        precision: r.precision,
        f1: r.f1,
        faithfulness: r.faithfulness,
        actionable: null,
      });
    }
    addSliceTable('train3', 'Train-3 Slice (Osage, EPA, Port St. Lucie)', extra);
  }

  if (report.cases.some((c) => c.slice === 'blind_ood')) {
    const extra = [];
    if (b.blindOod2?.graph_only_purified_beam) {
      const g = b.blindOod2.graph_only_purified_beam;
      extra.push({
        label: 'Dialectical `graph_only_purified` (Frozen Zero-Shot Beam)',
        units: g.cards,
        bytes: Math.round(g.briefBytes),
        plainRecall: g.plainRecall,
        weightedRecall: g.weightedRecall,
        precision: g.precision,
        f1: g.f1,
        faithfulness: g.faithfulness,
        actionable: null,
      });
    }
    if (b.blindOod2?.raw_retrieval_beam) {
      const r = b.blindOod2.raw_retrieval_beam;
      extra.push({
        label: 'Dialectical `raw_retrieval` (Frozen Zero-Shot Beam)',
        units: r.cards,
        bytes: Math.round(r.briefBytes),
        plainRecall: r.plainRecall,
        weightedRecall: r.weightedRecall,
        precision: r.precision,
        f1: r.f1,
        faithfulness: r.faithfulness,
        actionable: null,
      });
    }
    addSliceTable('blindOod2', 'Cross-Domain Blind OOD Slice (W3C AGWG, FDA PDUFA7)', extra);
  }

  if (report.cases.some((c) => ['port', 'spokane'].includes(c.key))) {
    const extra = [];
    if (b.labor2?.graph_only_purified_cv2Fold_beam) {
      const g = b.labor2.graph_only_purified_cv2Fold_beam;
      extra.push({
        label: 'Dialectical `graph_only_purified` (2-Fold CV Beam)',
        units: g.cards,
        bytes: Math.round(g.briefBytes),
        plainRecall: g.plainRecall,
        weightedRecall: g.weightedRecall,
        precision: g.precision,
        f1: g.f1,
        faithfulness: g.faithfulness,
        actionable: null,
      });
    }
    addSliceTable('labor2', 'Same-Domain Public-Sector Labor Slice (Port St. Lucie, Spokane)', extra);
  }

  lines.push('## Per-Case Chatbot Control Results', '');
  lines.push(
    '| Case | Profile | Status | Pts | Bytes | Invalid Cites | Grounded Matched | Weighted Rec | Precision | F1 | Ungrounded Semantic F1 | Faithfulness |',
  );
  lines.push(
    '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  );
  for (const r of report.results) {
    lines.push(
      `| ${r.name} | \`${r.profileId}\` | ${r.status} | ${r.points} | ${r.displayTextBytes} | ${r.invalidCitations} | ${r.matchedHotspots}/${r.referenceHotspots} | ${pct(r.weightedRecall)} | ${fmt(r.precision)} | **${fmt(r.f1)}** | ${fmt(r.semanticWithoutGroundingCheck?.f1)} | ${fmt(r.faithfulness)} |`,
    );
  }
  lines.push('');
  return lines.join('\n');
}

export async function runChatbotControlExperiment({
  fixture = false,
  cases: requestedCases,
  profiles: requestedProfiles,
  model = 'gpt-6.2-sol',
  scorerModel = 'gpt-6.2-sol',
  adapterPath = DEFAULT_ADAPTER,
  outputDir = DEFAULT_OUTPUT_DIR,
  reextractHotspots = false,
  replayOnly = false,
  workers = 3,
  retries = 2,
  generate: injectedGenerate,
  embed: injectedEmbed,
} = {}) {
  const profiles = resolveChatbotControlProfiles(requestedProfiles);
  let caseRows;
  let generate = injectedGenerate;
  let embed = injectedEmbed;

  if (fixture) {
    const fix = dialecticalFixture();
    const row = fix.cases[0];
    const sealed = sealDialecticalSnapshot(row.snapshot);
    const ref = fixtureReference({
      graph: { snapshot: sealed.snapshot },
      arms: { empty: { points: [] } },
    });
    caseRows = [
      {
        meta: {
          key: 'fixture-case-1',
          name: 'Fixture Case 1',
          slice: 'fixture',
          snapshotId: sealed.snapshot.snapshotId,
        },
        query: row.query,
        sealed,
        hotspots: ref.hotspots.map((h) => ({
          ...h,
          label: h.id,
          quote: h.id,
        })),
      },
    ];
    generate ??= fixtureGenerate;
    embed ??= fixtureEmbed;
  } else {
    const selected = resolveSelectedCases(requestedCases);
    const manifest = await readJson(DEFAULT_MANIFEST);
    const bySnapshot = new Map(
      manifest.cases.map((entry) => [entry.snapshot.snapshotId, entry]),
    );
    if (!generate && !replayOnly) {
      const mod = await import(
        `file:///${resolve(BUNDLE_ROOT, adapterPath).replace(/\\/gu, '/')}`
      );
      generate = mod.generate;
    }
    caseRows = await Promise.all(
      selected.map(async (meta) => {
        const entry = bySnapshot.get(meta.snapshotId);
        if (!entry) {
          throw new Error(
            `Manifest does not contain snapshot "${meta.snapshotId}".`,
          );
        }
        let hotspots;
        if (reextractHotspots) {
          const transcript = await readFile(meta.transcriptPath, 'utf8');
          const transcriptSha256 = sha256(transcript);
          const extractedPath = join(
            outputDir,
            'extracted-hotspots',
            `${meta.key}.json`,
          );
          if (existsSync(extractedPath)) {
            const cached = await readJson(extractedPath);
            if (cached.transcriptSha256 === transcriptSha256) {
              hotspots = cached.hotspots;
            } else if (replayOnly) {
              throw new Error(
                `Cached re-extracted hotspots for ${meta.key} are stale in --replay-only mode.`,
              );
            }
          } else if (replayOnly) {
            throw new Error(
              `Missing cached re-extracted hotspots for ${meta.key} in --replay-only mode: ${extractedPath}`,
            );
          }
          if (!hotspots) {
            process.stderr.write(
              `[chatbot-control] extracting transcript hotspots for ${meta.key} (${scorerModel})...\n`,
            );
            const extracted = await extractTranscriptHotspots(transcript, {
              generate,
              model: scorerModel,
              maxInputBytes: 32_000,
              maxHotspotsPerChunk: 12,
              maxTokens: 4096,
              timeoutMs: 120_000,
              workers,
              retries,
            });
            hotspots = extracted.hotspots;
            await writeJson(extractedPath, {
              caseKey: meta.key,
              snapshotId: meta.snapshotId,
              scorerModel,
              transcriptSha256,
              chunkCount: extracted.chunkCount,
              hotspots,
            });
          }
        } else {
          const hotspotPayload = await readJson(meta.hotspotsPath);
          hotspots = hotspotPayload.hotspots;
        }
        return {
          meta,
          query: entry.query,
          sealed: sealDialecticalSnapshot(entry.snapshot),
          hotspots,
        };
      }),
    );
  }

  const generations = new Map();
  const tasks = [];
  for (const caseRow of caseRows) {
    for (const profile of profiles) {
      tasks.push({ caseRow, profile });
    }
  }

  await mapConcurrent(tasks, workers, async ({ caseRow, profile }) => {
    const cachePath = join(
      outputDir,
      'generations',
      profile.id,
      `${caseRow.meta.key}.json`,
    );
    let result;
    if (existsSync(cachePath)) {
      result = await readJson(cachePath);
    } else if (replayOnly) {
      throw new Error(
        `Missing cached generation for (${caseRow.meta.key}, ${profile.id}) in --replay-only mode: ${cachePath}`,
      );
    } else {
      process.stderr.write(
        `[chatbot-control] generating ${profile.id} / ${caseRow.meta.key} (${model})...\n`,
      );
      result = await runChatbotWithRetries({
        profile,
        sealed: caseRow.sealed,
        query: caseRow.query,
        model,
        generate,
        embed,
        retries,
      });
      await writeJson(cachePath, {
        caseKey: caseRow.meta.key,
        snapshotId: caseRow.meta.snapshotId,
        profileId: profile.id,
        model,
        ...result,
      });
    }
    generations.set(`${caseRow.meta.key}:${profile.id}`, result);
  });

  const pointScores = new Map();
  await mapConcurrent(caseRows, workers, async (caseRow) => {
    const combinedPoints = [];
    for (const profile of profiles) {
      const gen = generations.get(`${caseRow.meta.key}:${profile.id}`);
      for (const point of gen.points ?? []) {
        combinedPoints.push({
          id: `${profile.id}:${point.id}`,
          text: point.text,
          state: 'unverified_hypothesis',
          anchors: point.anchors ?? [],
        });
      }
    }
    const pointsSha256 = sha256(combinedPoints);
    const hotspotsSha256 = sha256(caseRow.hotspots);
    const scoreCachePath = join(
      outputDir,
      'point-scores',
      `${caseRow.meta.key}.json`,
    );
    let score;
    if (existsSync(scoreCachePath)) {
      const cached = await readJson(scoreCachePath);
      const hotspotsMatch = reextractHotspots
        ? cached.hotspotsSha256 === hotspotsSha256
        : true;
      if (cached.pointsSha256 === pointsSha256 && hotspotsMatch) {
        score = cached;
      } else if (replayOnly) {
        throw new Error(
          `Cached point scores for ${caseRow.meta.key} are stale in --replay-only mode.`,
        );
      }
    } else if (replayOnly) {
      throw new Error(
        `Missing cached point scores for ${caseRow.meta.key} in --replay-only mode: ${scoreCachePath}`,
      );
    }

    if (!score) {
      if (!combinedPoints.length) {
        score = {
          caseKey: caseRow.meta.key,
          snapshotId: caseRow.meta.snapshotId,
          scorerModel,
          pointsSha256,
          assessments: [],
          hotspotMatches: [],
        };
      } else if (fixture) {
        score = {
          caseKey: caseRow.meta.key,
          snapshotId: caseRow.meta.snapshotId,
          scorerModel: 'deterministic-fixture',
          pointsSha256,
          assessments: combinedPoints.map((pt) => ({
            id: pt.id,
            grounded: Boolean(pt.anchors.length),
            actionable: /\b(check|confirm|compare)\b/i.test(pt.text),
          })),
          hotspotMatches: combinedPoints.flatMap((pt) =>
            pt.anchors.some(({ quote }) => /inspection passes/i.test(quote))
              ? [{ atomId: pt.id, hotspotId: 'inspection-gate', score: 1 }]
              : pt.anchors.some(({ quote }) => /\bwarehouse\b/i.test(quote))
                ? [{ atomId: pt.id, hotspotId: 'warehouse-receipt', score: 1 }]
                : [],
          ),
        };
      } else {
        process.stderr.write(
          `[chatbot-control] scoring ${combinedPoints.length} points for ${caseRow.meta.key} (${scorerModel})...\n`,
        );
        const scored = await scoreAnchoredPointsAgainstHotspots(
          {
            snapshotId: caseRow.meta.snapshotId,
            roleId: caseRow.sealed.snapshot.roleId,
            query: caseRow.query,
            points: combinedPoints,
          },
          caseRow.hotspots,
          {
            generate,
            model: scorerModel,
            batchSize: 24,
            matchBatchSize: 50,
            workers: 3,
            maxInputBytes: 32_000,
            maxTokens: 4096,
            timeoutMs: 120_000,
            retries,
          },
        );
        score = {
          caseKey: caseRow.meta.key,
          snapshotId: caseRow.meta.snapshotId,
          scorerModel,
          pointsSha256,
          hotspotsSha256,
          assessments: scored.assessments,
          hotspotMatches: scored.hotspotMatches,
        };
      }
      await writeJson(scoreCachePath, score);
    }
    pointScores.set(caseRow.meta.key, score);
  });

  const results = [];
  for (const caseRow of caseRows) {
    const pointScore = pointScores.get(caseRow.meta.key);
    for (const profile of profiles) {
      const generation = generations.get(`${caseRow.meta.key}:${profile.id}`);
      results.push(
        evaluateProfileCase({
          caseMeta: caseRow.meta,
          profile,
          generation,
          sealed: caseRow.sealed,
          hotspots: caseRow.hotspots,
          pointScore,
        }),
      );
    }
  }

  const summaryByProfile = {};
  for (const profile of profiles) {
    const rows = results.filter((r) => r.profileId === profile.id);
    summaryByProfile[profile.id] = {
      label: profile.label,
      mode: profile.mode,
      slices: {
        all6: summarizeRows(rows),
        train3: summarizeRows(rows.filter((r) => r.slice.startsWith('train_'))),
        blindOod2: summarizeRows(rows.filter((r) => r.slice === 'blind_ood')),
        labor2: summarizeRows(
          rows.filter((r) => ['port', 'spokane'].includes(r.caseKey)),
        ),
      },
    };
  }

  const dialecticalBenchmarks =
    !fixture && existsSync(DEFAULT_BENCHMARKS)
      ? await readJson(DEFAULT_BENCHMARKS)
      : {};

  const report = {
    experiment: 'general-chatbot-control-group',
    generatedAt: new Date().toISOString(),
    model: fixture ? 'deterministic-fixture' : model,
    scorerModel: fixture ? 'deterministic-fixture' : scorerModel,
    hotspotSource:
      reextractHotspots && !fixture
        ? 'reextracted_from_transcript'
        : 'frozen_data',
    sealedSplitsUntouched: ['dev (kyoto)', 'test (panama)'],
    profiles: profiles.map(
      ({ id, label, mode, allowSparse, maxSources, maxDisplayBytes }) => ({
        id,
        label,
        mode,
        allowSparse: Boolean(allowSparse),
        maxSources,
        maxDisplayBytes,
      }),
    ),
    cases: caseRows.map(({ meta, hotspots, sealed }) => ({
      key: meta.key,
      name: meta.name,
      slice: meta.slice,
      snapshotId: meta.snapshotId,
      documents: sealed.documents.length,
      passages: sealed.passages.length,
      hotspotsCount: hotspots.length,
    })),
    dialecticalBenchmarks,
    summaryByProfile,
    results,
  };

  await writeJson(join(outputDir, 'chatbot-control-report.json'), report);
  await writeFile(
    join(outputDir, 'chatbot-control-summary.md'),
    renderSummaryMarkdown(report) + '\n',
    'utf8',
  );
  return report;
}

export async function main() {
  const { values } = parseArgs({
    options: {
      fixture: { type: 'boolean', default: false },
      cases: { type: 'string' },
      profiles: { type: 'string' },
      model: { type: 'string', default: 'gpt-6.2-sol' },
      'scorer-model': { type: 'string', default: 'gpt-6.2-sol' },
      adapter: { type: 'string' },
      'output-dir': { type: 'string' },
      'reextract-hotspots': { type: 'boolean', default: false },
      'replay-only': { type: 'boolean', default: false },
      workers: { type: 'string', default: '3' },
      retries: { type: 'string', default: '2' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) {
    console.log(
      'node src/run-chatbot-control.mjs [--fixture] [--cases osage,epa,...] [--profiles long_context_default,...] [--model gpt-6.2-sol] [--scorer-model gpt-6.2-sol] [--adapter src/adapters/...] [--output-dir results] [--reextract-hotspots] [--replay-only]',
    );
    return;
  }
  const splitList = (raw) =>
    raw
      ? raw
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean)
      : undefined;

  const report = await runChatbotControlExperiment({
    fixture: values.fixture,
    cases: splitList(values.cases),
    profiles: splitList(values.profiles),
    model: values.model,
    scorerModel: values['scorer-model'],
    adapterPath: values.adapter ?? DEFAULT_ADAPTER,
    outputDir: values['output-dir']
      ? resolve(process.cwd(), values['output-dir'])
      : DEFAULT_OUTPUT_DIR,
    reextractHotspots: values['reextract-hotspots'],
    replayOnly: values['replay-only'],
    workers: Number.parseInt(values.workers, 10),
    retries: Number.parseInt(values.retries, 10),
  });
  console.log(JSON.stringify(report.summaryByProfile, null, 2));
}

await runCli(import.meta.url, main);
