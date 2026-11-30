import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { runCli } from '../cli.mjs';
import { buildBeforeCase } from '../../training_materials/fwb-topic-first/prepare.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const collectionLimits = { minCases: 8, maxCases: 15 };
const caseLimits = {
  minDocuments: 5,
  maxDocuments: 25,
  minWords: 1500,
  maxWords: 8000,
};
const sourceLimits = {
  maxDirectSources: caseLimits.maxDocuments,
  maxSecondarySources: caseLimits.maxDocuments,
};
const textForms = ['source-excerpt', 'source-grounded-brief'];
const pilotSplitVersion = 'negotiation-pilot-family-splits-1';
const planABySandboxSplit = new Map([
  ['preference_train', 'train'],
  ['critic_validation', null],
  ['sandbox_dev', 'dev'],
  ['final_test', 'test'],
]);
const nonempty = (value) =>
  typeof value === 'string' && value.trim().length > 0;
const wordCount = (value) =>
  (value.match(/[A-Za-z]+(?:['’\u2010-\u2013-][A-Za-z]+)*/g) ?? []).length;
const json = async (path) => JSON.parse(await readFile(path, 'utf8'));

function check(condition, message) {
  if (!condition) throw new Error(message);
}

export async function prepareCollection() {
  const dirs = (await readdir(root, { withFileTypes: true }))
    .filter((row) => row.isDirectory())
    .map(({ name }) => name)
    .sort();
  const caseRows = [];
  for (const directory of dirs) {
    const caseDirectory = join(root, directory);
    const data = await json(join(caseDirectory, 'case.json')).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (!data) continue;
    const { topicSeeds, domain, sources, familyId, caseId, snapshotId } = data;
    check(
      nonempty(domain) &&
        Array.isArray(topicSeeds) &&
        [1, 2].includes(topicSeeds.length) &&
        topicSeeds.every(
          (seed) =>
            nonempty(seed) && !/[\r\n]/.test(seed) && wordCount(seed) <= 12,
        ),
      `${directory}: needs a domain and one or two coarse topic labels.`,
    );
    check(
      Array.isArray(sources),
      `${directory}: a source register is required.`,
    );
    const modelSources = sources.filter(({ use }) => use === 'model');
    const normalizedUrls = modelSources.map(
      ({ url }) => (url ?? '').split('#')[0],
    );
    check(
      modelSources.every(({ textForm }) => textForms.includes(textForm)) &&
        new Set(normalizedUrls).size === modelSources.length,
      `${directory}: source texts need a documented form and unique original documents.`,
    );
    const target = await json(join(caseDirectory, 'target-metadata.json'));
    check(
      [
        target.title,
        target.date,
        target.publisher,
        target.url,
        target.recordKind,
      ].every(nonempty) &&
        ['unread', 'topic-extraction-only'].includes(target.contentStatus) &&
        /^https?:\/\//.test(target.url),
      `${directory}: needs a separately documented official meeting record.`,
    );
    const { input, stats } = await buildBeforeCase({
      caseDirectory,
      track: { id: directory, topicSeeds },
      limits: sourceLimits,
      data,
      allowPublicInRole: true,
    });
    check(
      stats.direct >= 2 && stats.secondary >= 1,
      `${directory}: needs direct evidence and an admitted one-hop source.`,
    );
    const serializedInput = JSON.stringify(input);
    check(
      [target.url, target.alternateRecordUrl, target.catalogUrl]
        .filter(nonempty)
        .every((url) => !serializedInput.includes(url)),
      `${directory}: target record leaked into model input.`,
    );
    const words = input.snapshot.documents.reduce(
      (sum, { text }) => sum + wordCount(text),
      0,
    );
    const documents = input.snapshot.documents.length;
    check(
      documents >= caseLimits.minDocuments &&
        documents <= caseLimits.maxDocuments,
      `${directory}: ${documents} background documents. Expected ${caseLimits.minDocuments}–${caseLimits.maxDocuments} per case.`,
    );
    check(
      words >= caseLimits.minWords && words <= caseLimits.maxWords,
      `${directory}: ${words} English words. Expected ${caseLimits.minWords}–${caseLimits.maxWords} per case.`,
    );
    const supervision = modelSources.map(({ id, tier, role, linkedFrom }) => ({
      documentId: id,
      tier,
      role,
      ...(linkedFrom ? { linkedFrom } : {}),
    }));
    caseRows.push({
      input,
      supervision,
      stats: {
        ...stats,
        directory,
        domain,
        backgroundDocuments: documents,
        words,
      },
      identity: { familyId, caseId, snapshotId },
    });
  }
  for (const field of ['familyId', 'caseId', 'snapshotId']) {
    check(
      new Set(caseRows.map(({ identity }) => identity[field])).size ===
        caseRows.length,
      `${field} must be unique across the collection.`,
    );
  }
  const totals = caseRows.reduce(
    (total, { stats }) => ({
      cases: total.cases + 1,
      documents: total.documents + stats.backgroundDocuments,
      words: total.words + stats.words,
    }),
    { cases: 0, documents: 0, words: 0 },
  );
  check(
    totals.cases >= collectionLimits.minCases &&
      totals.cases <= collectionLimits.maxCases,
    `Collection has ${totals.cases} cases. Expected ${collectionLimits.minCases}–${collectionLimits.maxCases}.`,
  );
  return { caseRows, totals };
}

function pilotCases(split, caseRows) {
  const { schemaVersion, sandboxFamilySplits, planAFamilySplits } = split;
  const isRecord = (value) =>
    value !== null && typeof value === 'object' && !Array.isArray(value);
  check(
    schemaVersion === pilotSplitVersion &&
      isRecord(sandboxFamilySplits) &&
      isRecord(planAFamilySplits),
    'Invalid pilot family split file.',
  );
  const known = new Set(caseRows.map(({ identity }) => identity.familyId));
  check(
    Object.keys(sandboxFamilySplits).length === known.size &&
      Object.keys(sandboxFamilySplits).every((familyId) =>
        known.has(familyId),
      ) &&
      Object.keys(planAFamilySplits).every((familyId) => known.has(familyId)),
    'Pilot family names must match the prepared source collection.',
  );
  for (const familyId of known) {
    const planASplit = planABySandboxSplit.get(sandboxFamilySplits[familyId]);
    check(
      planASplit !== undefined &&
        (planASplit === null
          ? !Object.hasOwn(planAFamilySplits, familyId)
          : planAFamilySplits[familyId] === planASplit),
      `${familyId}: Plan A must preserve the pilot train, development and held-out boundary.`,
    );
  }
  return caseRows.filter(({ identity }) =>
    Object.hasOwn(planAFamilySplits, identity.familyId),
  );
}

export async function main() {
  const { values } = parseArgs({
    options: {
      out: { type: 'string' },
      model: { type: 'string' },
      'pilot-split': { type: 'boolean' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log(
      'node dialectical-pipeline/training_materials/prepare.mjs [--out NEW_DIRECTORY --model MODEL [--pilot-split]]',
    );
    return;
  }
  check(!values.out || nonempty(values.model), '--out requires --model MODEL.');
  const { caseRows, totals } = await prepareCollection();
  const pilot = values['pilot-split']
    ? await json(join(root, 'pilot-family-splits.json'))
    : null;
  const selected = pilot ? pilotCases(pilot, caseRows) : caseRows;
  const audit = {
    constraintsScope: 'per-case',
    caseLimits,
    ...totals,
    byCase: caseRows.map(({ stats }) => stats),
    ...(pilot
      ? {
          pilot: {
            schemaVersion: pilot.schemaVersion,
            selectedPlanACases: selected.length,
            planASplits: pilot.planAFamilySplits,
          },
        }
      : {}),
  };
  if (values.out) {
    const out = resolve(values.out);
    await mkdir(out, { recursive: true });
    const write = (name, content) =>
      writeFile(join(out, name), content, { flag: 'wx' });
    const inputs = selected.map(({ input }) => input);
    const familySplits =
      pilot?.planAFamilySplits ??
      Object.fromEntries(
        inputs.map(({ snapshot }) => [snapshot.familyId, 'test']),
      );
    await Promise.all([
      write(
        'manifest.json',
        `${JSON.stringify(
          {
            collectionDesign: 'two-pass-before-documents',
            ...(pilot ? { familySplitVersion: pilot.schemaVersion } : {}),
            cases: inputs,
            familySplits,
            config: {
              model: values.model,
              evaluationSplit: 'test',
              graph: { plan: 'A' },
              selector: { plan: pilot ? 'A' : 'B' },
              budgets: {
                maxCards: 4,
                maxSources: 8,
                maxBriefBytes: 3500,
                maxExpansions: 4,
              },
              chatbotBudgets: { maxInput: 48000 },
            },
          },
          null,
          2,
        )}\n`,
      ),
      write(
        'source-supervision.jsonl',
        selected
          .map(({ input, supervision }) =>
            JSON.stringify({
              ...input,
              annotationType: 'document-provenance-and-retrieval-tier',
              supervision,
            }),
          )
          .join('\n') + '\n',
      ),
      write('audit.json', `${JSON.stringify(audit, null, 2)}\n`),
    ]);
  }
  console.log(JSON.stringify(audit, null, 2));
}

await runCli(import.meta.url, main);
