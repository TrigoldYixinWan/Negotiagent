import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  sealDialecticalSnapshot,
  validateDialecticalAnchor,
} from '../../dialectical-pipeline/graph/dialectical-graph.mjs';
import { runCli } from '../../dialectical-pipeline/cli.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const splits = ['train', 'dev', 'test'];
const phases = ['before', 'record', 'context'];
const relations = ['direct', 'foreshadowed', 'new_in_record'];
const recordKinds = [
  'official_transcript',
  'attributed_minutes',
  'recording_transcript',
  'written_exchange',
];
const datePattern =
  /^(\d{4}-\d{2}-\d{2})(T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2}))?$/;
const nonempty = (value) =>
  typeof value === 'string' && value.trim().length > 0;
const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));

function check(condition, detail) {
  if (!condition) throw new Error(detail);
}

function timestamp(value, zone, label) {
  const match = typeof value === 'string' && value.match(datePattern);
  const parsed =
    match && Date.parse(match[2] ? value : `${value}T23:59:59.999${zone}`);
  check(Number.isFinite(parsed), `${label} needs an ISO date or time.`);
  return parsed;
}

function sourceExcerpt(dir, source) {
  const path = source.path;
  const file = resolve(dir, path);
  const [subDir] = relative(dir, file).split(/[\\/]/);
  check(
    !isAbsolute(path) && subDir === source.phase && file.endsWith('.txt'),
    `${source.id} must reference a UTF-8 text file in its phase directory.`,
  );
  return readFile(file, 'utf8');
}

function exactAnchor(text, row) {
  const { sourceId, quote, occurrence } = row;
  check(nonempty(quote), `${sourceId}: missing a literal quote.`);
  const offsets = [];
  for (
    let at = text.indexOf(quote);
    at !== -1;
    at = text.indexOf(quote, at + 1)
  ) {
    offsets.push(at);
  }
  check(
    occurrence === undefined
      ? offsets.length === 1
      : Number.isSafeInteger(occurrence) &&
          occurrence > 0 &&
          occurrence <= offsets.length,
    `${sourceId}: quote is missing, ambiguous or has an invalid occurrence.`,
  );
  const start = Array.from(
    text.slice(0, offsets[(occurrence ?? 1) - 1]),
  ).length;
  return {
    documentId: sourceId,
    start,
    end: start + Array.from(quote).length,
    quote,
  };
}

export async function prepareEvidenceCase(dir, data) {
  const {
    caseId,
    familyId,
    snapshotId,
    roleId,
    query,
    target,
    cutoff,
    recordKind,
    sources,
    topics,
  } = data;
  const zone = typeof cutoff === 'string' && cutoff.match(datePattern)?.[3];
  check(
    data.schemaVersion === 'fwb-evidence-case-1' &&
      zone &&
      recordKinds.includes(recordKind) &&
      [caseId, familyId, snapshotId, roleId, query, target].every(nonempty) &&
      Array.isArray(sources) &&
      Array.isArray(topics) &&
      topics.length > 0,
    `Invalid case identity or schema in ${dir}.`,
  );
  const cutoffTime = timestamp(cutoff, zone, caseId);
  const index = new Map();
  const checkedOriginals = new Map();
  for (const source of sources) {
    const { id, phase, url } = source;
    check(
      nonempty(id) &&
        !index.has(id) &&
        phases.includes(phase) &&
        /^https?:\/\//i.test(url ?? '') &&
        [
          source.title,
          source.publisher,
          source.locator,
          source.accessBasis,
        ].every(nonempty),
      `${caseId}: invalid or duplicate source identity ${id}.`,
    );
    const observedAt =
      source.availableAt === undefined
        ? null
        : timestamp(source.availableAt, zone, id);
    check(
      phase !== 'before' || (observedAt !== null && observedAt < cutoffTime),
      `${id} must be available strictly before ${cutoff}.`,
    );
    check(
      phase === 'context' || nonempty(source.path),
      `${id} is missing an excerpt.`,
    );
    const text = source.path ? await sourceExcerpt(dir, source) : null;
    check(text === null || nonempty(text), `${id} has an empty excerpt.`);
    if (source.originalPath) {
      const file = resolve(dir, source.originalPath);
      const fromCorpus = relative(dirname(root), file);
      check(
        !isAbsolute(source.originalPath) &&
          !isAbsolute(fromCorpus) &&
          fromCorpus.split(/[\\/]/)[0] !== '..' &&
          /^[0-9a-f]{64}$/.test(source.originalSha256 ?? ''),
        `${id}: original must be a local corpus file with its recorded SHA-256.`,
      );
      if (!checkedOriginals.has(file)) {
        checkedOriginals.set(
          file,
          createHash('sha256')
            .update(await readFile(file))
            .digest('hex'),
        );
      }
      check(
        checkedOriginals.get(file) === source.originalSha256,
        `${id}: original SHA-256 mismatch.`,
      );
    }
    index.set(id, { source, text, observedAt });
  }
  const input = [...index.values()].filter(
    ({ source }) => source.phase === 'before',
  );
  check(
    input.length > 0 && sources.some(({ phase }) => phase === 'record'),
    `${caseId}: no dated before/record pair.`,
  );
  const distinctTimes = [
    ...new Set(input.map(({ observedAt }) => observedAt)),
  ].sort((a, b) => a - b);
  const turns = new Map(distinctTimes.map((date, i) => [date, i]));
  const documents = input.map(({ source, text, observedAt }) => ({
    id: source.id,
    text,
    availableFromTurn: turns.get(observedAt),
    roleIds: [roleId],
    ...(nonempty(source.party) ? { party: source.party } : {}),
  }));
  const snapshot = {
    caseId,
    familyId,
    snapshotId,
    roleId,
    asOfTurn: turns.size,
    documents,
  };
  const sealed = sealDialecticalSnapshot(snapshot);
  check(
    sealed.documents.length === documents.length,
    `${caseId} lost an admitted document during sealing.`,
  );
  const sealedDocs = new Map(sealed.documents.map((doc) => [doc.id, doc]));
  const spans = (rows, phase) =>
    rows.map((row) => {
      const entry = index.get(row.sourceId);
      check(
        entry?.source.phase === phase,
        `${caseId}: ${row.sourceId} is outside the ${phase} side.`,
      );
      const anchor = exactAnchor(entry.text, row);
      if (phase === 'before') {
        check(
          validateDialecticalAnchor(anchor, sealedDocs),
          `${caseId}: anchor is not visible in the sealed snapshot.`,
        );
      }
      return anchor;
    });
  const topicIds = new Set();
  const checkedTopics = topics.map(
    ({ id, label, relation, rationale, before, record }) => {
      check(
        [id, label, rationale].every(nonempty) &&
          !topicIds.has(id) &&
          relations.includes(relation) &&
          Array.isArray(before) &&
          Array.isArray(record) &&
          record.length > 0 &&
          (relation === 'new_in_record' ? !before.length : before.length > 0),
        `${caseId}: invalid or duplicate topic ${id}.`,
      );
      topicIds.add(id);
      return {
        id,
        label,
        relation,
        rationale,
        before: spans(before, 'before'),
        record: spans(record, 'record'),
      };
    },
  );
  return {
    input: { query, snapshot },
    review: {
      ...sealed.snapshot,
      cutoff,
      target,
      recordKind,
      sources,
      topics: checkedTopics,
    },
    counts: {
      beforeDocuments: documents.length,
      beforeBytes: documents.reduce(
        (sum, { text }) => sum + Buffer.byteLength(text),
        0,
      ),
      recordDocuments: sources.filter(({ phase }) => phase === 'record').length,
      contextSources: sources.filter(({ phase }) => phase === 'context').length,
      verifiedLocalOriginals: checkedOriginals.size,
      topics: topics.length,
      anchors: checkedTopics.reduce(
        (sum, { before, record }) => sum + before.length + record.length,
        0,
      ),
    },
  };
}

export async function main() {
  const { values } = parseArgs({
    options: {
      out: { type: 'string' },
      model: { type: 'string' },
      'evaluation-split': { type: 'string', default: 'test' },
      'include-written': { type: 'boolean' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log(
      'node training_materials/fwb-style/prepare.mjs [--out DIR --model MODEL] [--evaluation-split dev|test] [--include-written]',
    );
    return;
  }
  const evaluationSplit = values['evaluation-split'];
  check(
    ['dev', 'test'].includes(evaluationSplit),
    'Evaluation split must be dev or test.',
  );
  check(
    !values.out || nonempty(values.model),
    '--out requires a provider model ID in --model.',
  );
  const familySplits = await readJson(join(root, 'pilot-splits.json'));
  const families = new Set();
  const caseIds = new Set();
  const snapshotIds = new Set();
  const cases = [];
  const reviewCases = [];
  const counts = [];
  const dirs = (await readdir(root, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => name)
    .sort();
  for (const name of dirs) {
    const dir = join(root, name);
    const data = await readJson(join(dir, 'case.json')).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (!data) continue;
    const { familyId, caseId, snapshotId } = data;
    check(
      Object.hasOwn(familySplits, familyId) &&
        splits.includes(familySplits[familyId]),
      `${familyId} needs a fixed split.`,
    );
    check(
      !caseIds.has(caseId) && !snapshotIds.has(snapshotId),
      `Duplicate case or snapshot ${snapshotId}.`,
    );
    families.add(familyId);
    caseIds.add(caseId);
    snapshotIds.add(snapshotId);
    const {
      input,
      review,
      counts: stats,
    } = await prepareEvidenceCase(dir, data);
    const modelInput =
      review.recordKind !== 'written_exchange' ||
      values['include-written'] === true;
    if (modelInput) cases.push(input);
    reviewCases.push({ ...review, directory: name });
    counts.push({
      caseId,
      familyId,
      split: familySplits[familyId],
      recordKind: review.recordKind,
      modelInput,
      ...stats,
    });
  }
  check(
    reviewCases.length > 0 &&
      families.size === Object.keys(familySplits).length,
    'Split table and evidence families differ.',
  );
  const summary = {
    caseCount: reviewCases.length,
    familyCount: families.size,
    modelInputCaseCount: cases.length,
    counts,
  };
  if (values.out) {
    check(
      counts.some(
        ({ split, modelInput }) => modelInput && split === evaluationSplit,
      ),
      `No ${evaluationSplit} snapshots.`,
    );
    const modelSplits = Object.fromEntries(
      cases.map(({ snapshot: { familyId } }) => [
        familyId,
        familySplits[familyId],
      ]),
    );
    const paths = {
      modelInput: join(resolve(values.out), 'model-input'),
      reviewOnly: join(resolve(values.out), 'review-only'),
      trainOnly: join(resolve(values.out), 'train-only'),
    };
    await Promise.all(
      Object.values(paths).map((path) => mkdir(path, { recursive: true })),
    );
    const write = (folder, name, payload) =>
      writeFile(
        join(paths[folder], name),
        `${JSON.stringify(payload, null, 2)}\n`,
        { flag: 'wx' },
      );
    await Promise.all([
      write('modelInput', 'manifest.json', {
        collectionDesign: 'outcome-informed-diagnostic',
        familySplits: modelSplits,
        cases,
        config: {
          model: values.model,
          evaluationSplit,
          graph: { plan: 'A' },
          selector: { plan: 'B' },
          budgets: {
            maxCards: 4,
            maxSources: 8,
            maxBriefBytes: 3500,
            maxExpansions: 4,
          },
          chatbotBudgets: { maxInput: 48000 },
        },
      }),
      write('reviewOnly', 'source-topic-crosswalk.json', {
        schemaVersion: 'fwb-evidence-review-1',
        collectionDesign: 'outcome-informed-diagnostic',
        familySplits,
        cases: reviewCases,
      }),
      write('trainOnly', 'source-topic-crosswalk.json', {
        schemaVersion: 'fwb-evidence-review-1',
        collectionDesign: 'outcome-informed-diagnostic',
        familySplits: Object.fromEntries(
          Object.entries(modelSplits).filter(([, split]) => split === 'train'),
        ),
        cases: reviewCases.filter(
          ({ familyId }) => modelSplits[familyId] === 'train',
        ),
      }),
    ]);
    summary.outputs = paths;
  }
  console.log(JSON.stringify(summary, null, 2));
}

await runCli(import.meta.url, main);
