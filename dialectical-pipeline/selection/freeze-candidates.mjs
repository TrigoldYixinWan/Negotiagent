import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { runCli } from '../cli.mjs';
import {
  adapterSourceSha256,
  createCandidateAdjudicationPacket,
  freezeSelectionCandidates,
} from './frozen-candidates.mjs';

export async function main() {
  const { values } = parseArgs({
    options: {
      input: { type: 'string' },
      adapter: { type: 'string' },
      'output-dir': { type: 'string' },
      split: { type: 'string', default: 'train' },
      'case-limit': { type: 'string' },
      workers: { type: 'string', default: '1' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const usage =
    'Usage: node --import tsx dialectical-pipeline/selection/freeze-candidates.mjs --input MANIFEST --adapter ADAPTER --output-dir NEW_DIR [--split train|dev|test] [--case-limit N] [--workers 1|2|3]';
  if (values.help) {
    console.log(usage);
    return;
  }
  if (!values.input || !values.adapter || !values['output-dir'])
    throw new Error(usage);
  const caseLimit =
    values['case-limit'] === undefined
      ? undefined
      : Number(values['case-limit']);
  if (
    caseLimit !== undefined &&
    (!Number.isSafeInteger(caseLimit) || caseLimit < 1)
  ) {
    throw new Error('--case-limit must be a positive integer.');
  }
  const workers = Number(values.workers);
  if (!Number.isSafeInteger(workers) || workers < 1 || workers > 3)
    throw new Error('--workers must be 1, 2 or 3.');
  if (!['train', 'dev', 'test'].includes(values.split))
    throw new Error('Invalid --split.');
  const adapterPath = resolve(values.adapter);
  const [{ config, cases, familySplits }, adapter, bytes] = await Promise.all([
    readFile(values.input, 'utf8').then(JSON.parse),
    import(pathToFileURL(adapterPath).href),
    readFile(adapterPath),
  ]);
  const model = config?.builderModel ?? config?.model;
  if (
    !config?.budgets ||
    !Array.isArray(cases) ||
    !cases.length ||
    !model ||
    typeof adapter.generate !== 'function'
  ) {
    throw new Error(
      'Candidate freezing needs cases, resource budgets, a graph model and a generation adapter.',
    );
  }
  const out = values['output-dir'];
  await mkdir(out);
  const artifact = await freezeSelectionCandidates({
    cases,
    familySplits,
    split: values.split,
    builder: { model, generate: adapter.generate, options: config.graph },
    embed: adapter.embed,
    rerank: adapter.rerank,
    budgets: config.budgets,
    adapterSha256: adapterSourceSha256(bytes),
    caseLimit,
    workers,
    onCase: ({ snapshotId, status }) =>
      console.error(`${snapshotId}: ${status}`),
  });
  const packet = createCandidateAdjudicationPacket(artifact);
  const files = {
    frozenCandidates: join(out, 'frozen-candidates.json'),
    reviewPacket: join(out, 'review-packet.json'),
  };
  const save = (path, value) =>
    writeFile(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
  await save(files.frozenCandidates, artifact);
  await save(files.reviewPacket, packet);
  const casesByStatus = {};
  for (const { status } of Object.values(artifact.bySnapshot)) {
    casesByStatus[status] = (casesByStatus[status] ?? 0) + 1;
  }
  console.log(
    JSON.stringify(
      {
        split: artifact.split,
        digest: artifact.digest,
        casesByStatus,
        ...files,
      },
      null,
      2,
    ),
  );
  if (!casesByStatus.ready) process.exitCode = 2;
}

await runCli(import.meta.url, main);
