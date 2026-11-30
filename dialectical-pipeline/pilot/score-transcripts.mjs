import { mkdir, readFile, writeFile } from 'node:fs/promises';
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { runCli } from '../cli.mjs';
import {
  adapterSourceSha256,
  validateFrozenCandidates,
} from '../selection/frozen-candidates.mjs';
import { scoreFrozenTrainingCandidates } from '../selection/transcript-scoring.mjs';
import { loadReviewTranscripts } from './transcript-input.mjs';

const json = async (path) => JSON.parse(await readFile(path, 'utf8'));
const writeJson = (path, data) =>
  writeFile(path, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });

function within(directory, target) {
  const difference = relative(directory, target);
  return (
    difference === '' ||
    (!isAbsolute(difference) &&
      difference !== '..' &&
      !difference.startsWith(`..${sep}`))
  );
}

export async function main() {
  const { values } = parseArgs({
    options: {
      input: { type: 'string' },
      splits: { type: 'string' },
      'frozen-candidates': { type: 'string' },
      'builder-adapter': { type: 'string' },
      'review-index': { type: 'string' },
      'scorer-adapter': { type: 'string' },
      'scorer-model': { type: 'string' },
      'output-dir': { type: 'string' },
      family: { type: 'string', multiple: true },
      'batch-size': { type: 'string' },
      workers: { type: 'string' },
      'max-input-bytes': { type: 'string' },
      'max-tokens': { type: 'string' },
      'timeout-ms': { type: 'string' },
      retries: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const usage =
    'node --import tsx dialectical-pipeline/pilot/score-transcripts.mjs --input MANIFEST --splits SPLITS --frozen-candidates CACHE --builder-adapter MODULE --review-index REVIEW_ONLY_INDEX --scorer-adapter MODULE --scorer-model MODEL --output-dir NEW_DIR';
  if (values.help) {
    console.log(usage);
    return;
  }
  const required = [
    'input',
    'splits',
    'frozen-candidates',
    'builder-adapter',
    'review-index',
    'scorer-adapter',
    'scorer-model',
    'output-dir',
  ];
  if (required.some((key) => !values[key])) throw new Error(usage);
  const outputDir = resolve(values['output-dir']);
  const indexPath = resolve(values['review-index']);
  const reviewDir = dirname(indexPath);
  if (within(reviewDir, outputDir) || within(outputDir, reviewDir)) {
    throw new Error(
      'Keep the reward output and private reviewer source directory separate.',
    );
  }
  const [manifest, splits, artifact, builderBytes, scorer] = await Promise.all([
    json(values.input),
    json(values.splits),
    json(values['frozen-candidates']),
    readFile(values['builder-adapter']),
    import(pathToFileURL(resolve(values['scorer-adapter'])).href),
  ]);
  const { cases, config, familySplits } = manifest;
  if (config?.selector?.plan !== 'A' || typeof scorer.generate !== 'function') {
    throw new Error('Scoring requires Plan A and a generation adapter.');
  }
  const ready = validateFrozenCandidates(artifact, {
    cases,
    familySplits,
    builder: {
      model: config.builderModel ?? config.model,
      options: config.graph,
    },
    budgets: config.budgets,
    adapterSha256: adapterSourceSha256(builderBytes),
  });
  const familyIds = values.family;
  const records = await loadReviewTranscripts({
    manifest,
    splits,
    indexPath,
    familyIds,
    allowSubset: Boolean(familyIds),
  });
  const selectedSnapshotIds = records.map(({ snapshotId }) => snapshotId);
  if (records.some(({ snapshotId }) => !ready.has(snapshotId))) {
    throw new Error(
      'Every reviewed training record needs a ready frozen candidate entry.',
    );
  }
  const numeric = (key) =>
    values[key] === undefined ? undefined : Number(values[key]);
  const progress = ({ snapshotId, stage, completed, total }) =>
    console.error(JSON.stringify({ snapshotId, stage, completed, total }));
  if (selectedSnapshotIds.some((id) => !/^[a-z0-9][a-z0-9-]*$/i.test(id))) {
    throw new Error(
      'A training snapshot ID cannot be used for reviewer checkpointing.',
    );
  }
  const diagnosticsDir = join(reviewDir, `scoring-${basename(outputDir)}`);
  await mkdir(outputDir);
  await mkdir(diagnosticsDir);
  const { reference, diagnostics } = await scoreFrozenTrainingCandidates({
    artifact,
    familySplits,
    transcriptsBySnapshot: Object.fromEntries(
      records.map(({ snapshotId, text }) => [snapshotId, text]),
    ),
    ...(familyIds ? { selectedSnapshotIds } : {}),
    generate: scorer.generate,
    model: values['scorer-model'],
    batchSize: numeric('batch-size'),
    workers: numeric('workers'),
    maxInputBytes: numeric('max-input-bytes'),
    maxTokens: numeric('max-tokens'),
    timeoutMs: numeric('timeout-ms'),
    retries: numeric('retries'),
    onProgress: progress,
    onCase: ({ snapshotId, diagnostics: caseDiagnostics }) =>
      writeJson(join(diagnosticsDir, `${snapshotId}.json`), caseDiagnostics),
  });
  const outputName = 'train-references.json';
  const diagnosticName = 'transcript-scoring-diagnostics.json';
  await writeJson(join(outputDir, outputName), reference);
  await writeJson(join(diagnosticsDir, diagnosticName), {
    schemaVersion: 'plan-a-transcript-review-1',
    records: records.map(
      ({ caseId, familyId, snapshotId, sha256, provenance }) => ({
        caseId,
        familyId,
        snapshotId,
        sha256,
        provenance,
      }),
    ),
    diagnostics,
  });
  console.log(
    JSON.stringify(
      {
        scorerModel: values['scorer-model'],
        scoredTrainingCases: selectedSnapshotIds.length,
        selectedSnapshotIds,
        frozenCandidatesSha256: artifact.digest,
        output: join(outputDir, outputName),
        reviewDiagnostics: join(diagnosticsDir, diagnosticName),
      },
      null,
      2,
    ),
  );
}

await runCli(import.meta.url, main);
