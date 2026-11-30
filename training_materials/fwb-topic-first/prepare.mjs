import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { runCli } from '../../dialectical-pipeline/cli.mjs';
import { sealDialecticalSnapshot } from '../../dialectical-pipeline/graph/dialectical-graph.mjs';

const directory = dirname(fileURLToPath(import.meta.url));
const nonempty = (value) =>
  typeof value === 'string' && value.trim().length > 0;
const https = (value) => nonempty(value) && /^https?:\/\/[^/]+/i.test(value);
const sourceId = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const isoMonth = /^\d{4}-(?:0[1-9]|1[0-2])$/;
const isoYear = /^\d{4}$/;
const isoTime =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function time(value, zone) {
  if (typeof value !== 'string') return NaN;
  if (isoYear.test(value)) value = `${value}-12-31`;
  if (isoMonth.test(value)) {
    const end = new Date(`${value}-01T00:00:00Z`);
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
    value = end.toISOString().slice(0, 10);
  }
  if (isoDate.test(value)) return Date.parse(`${value}T23:59:59.999${zone}`);
  return isoTime.test(value) ? Date.parse(value) : NaN;
}

export async function buildBeforeCase({
  caseDirectory,
  track,
  limits,
  data,
  directOnly = false,
  allowPublicInRole = false,
}) {
  const { caseId, familyId, snapshotId, cutoff, roleId, scopeBasis, sources } =
    data;
  const dayCutoff = typeof cutoff === 'string' && isoDate.test(cutoff);
  const zone = dayCutoff
    ? 'Z'
    : typeof cutoff === 'string' && cutoff.match(isoTime)?.[1];
  check(
    data.schemaVersion === 'fwb-topic-case-1' &&
      data.trackId === track.id &&
      zone &&
      [caseId, familyId, snapshotId, roleId, scopeBasis?.locator].every(
        nonempty,
      ) &&
      https(scopeBasis?.url) &&
      Array.isArray(sources),
    `${track.id}: invalid case identity or scope basis.`,
  );
  const cutoffTime = dayCutoff ? Date.parse(cutoff) : time(cutoff, zone);
  check(Number.isFinite(cutoffTime), `${track.id}: invalid cutoff.`);

  const indexed = new Map();
  for (const source of sources) {
    const { id, tier, use, url, linkedFrom } = source;
    check(
      typeof id === 'string' &&
        sourceId.test(id) &&
        !indexed.has(id) &&
        ['direct', 'secondary'].includes(tier) &&
        ['model', 'reference'].includes(use) &&
        https(url) &&
        [
          source.role,
          source.title,
          source.publisher,
          source.locator,
          source.reason,
        ].every(nonempty),
      `${track.id}: invalid or duplicate source ${id}.`,
    );
    check(
      tier === 'secondary' || linkedFrom === undefined,
      `${id}: a direct source must not depend on another source.`,
    );
    indexed.set(id, source);
  }
  const direct = sources.filter(({ tier }) => tier === 'direct');
  const secondary = sources.filter(({ tier }) => tier === 'secondary');
  check(
    direct.length > 0 && direct.length <= limits.maxDirectSources,
    `${track.id}: direct-source budget exceeded or empty.`,
  );
  check(
    secondary.length <= limits.maxSecondarySources,
    `${track.id}: secondary-source budget exceeded.`,
  );
  for (const source of secondary) {
    const parent = indexed.get(source.linkedFrom);
    check(
      parent?.tier === 'direct' &&
        (source.use !== 'model' || parent.use === 'model'),
      `${source.id}: needs a one-hop link to a verified direct source.`,
    );
  }

  const admitted = [];
  for (const source of sources.filter(({ use }) => use === 'model')) {
    const observed = time(source.availableAt, zone);
    const requiredVisibility =
      roleId === 'public-premeeting-view'
        ? 'public-before-cutoff'
        : 'role-confirmed';
    check(
      Number.isFinite(observed) &&
        observed < cutoffTime &&
        (!dayCutoff || source.availableAt.slice(0, 10) < cutoff) &&
        (source.visibility === requiredVisibility ||
          (allowPublicInRole && source.visibility === 'public-before-cutoff')),
      `${source.id}: unavailable to the declared view strictly before its cutoff.`,
    );
    check(
      source.path === `before/${source.id}.txt`,
      `${source.id}: model input must be a named before excerpt.`,
    );
    if (directOnly && source.tier === 'secondary') continue;
    const text = await readFile(join(caseDirectory, source.path), 'utf8');
    check(nonempty(text), `${source.id}: empty before excerpt.`);
    admitted.push({ source, text, observed });
  }
  check(
    admitted.some(({ source }) => source.tier === 'direct'),
    `${track.id}: no direct evidence admitted.`,
  );
  const times = [...new Set(admitted.map(({ observed }) => observed))].sort(
    (a, b) => a - b,
  );
  const turns = new Map(times.map((value, index) => [value, index]));
  const snapshot = {
    caseId,
    familyId,
    roleId,
    snapshotId: directOnly ? `${snapshotId}-direct-only` : snapshotId,
    asOfTurn: turns.size,
    documents: admitted.map(({ source, text, observed }) => ({
      id: source.id,
      text,
      availableFromTurn: turns.get(observed),
      roleIds: [roleId],
      ...(nonempty(source.party) ? { party: source.party } : {}),
    })),
  };
  const sealed = sealDialecticalSnapshot(snapshot);
  check(
    sealed.documents.length === admitted.length,
    `${track.id}: sealed snapshot lost an admitted document.`,
  );
  const focus = track.topicSeeds.map((topic) => `- ${topic}`).join('\n');
  return {
    input: {
      query: `Prepare for the ${track.id.replaceAll('-', ' ')} negotiation using the provided documents. Focus on these issues:\n${focus}`,
      snapshot,
    },
    stats: {
      caseId,
      familyId,
      snapshotId: snapshot.snapshotId,
      sourceSha256: sealed.snapshot.sourceSha256,
      direct: admitted.filter(({ source }) => source.tier === 'direct').length,
      secondary: admitted.filter(({ source }) => source.tier === 'secondary')
        .length,
      bytes: snapshot.documents.reduce(
        (total, { text }) => total + Buffer.byteLength(text),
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
      'direct-only': { type: 'boolean' },
      'minutes-seeded': { type: 'boolean' },
      'catalog-screened': { type: 'boolean' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log(
      'node training_materials/fwb-topic-first/prepare.mjs [--out NEW_MANIFEST --model MODEL] [--direct-only] [--minutes-seeded | --catalog-screened]',
    );
    return;
  }
  check(!values.out || nonempty(values.model), '--out requires --model MODEL.');
  const minutesSeeded = values['minutes-seeded'] === true;
  const catalogScreened = values['catalog-screened'] === true;
  check(!minutesSeeded || !catalogScreened, 'Choose one collection plan.');
  const planName = minutesSeeded
    ? 'minutes-plan.json'
    : catalogScreened
      ? 'screened-plan.json'
      : 'topic-plan.json';
  const collectionDesign = minutesSeeded
    ? 'minutes-topics-only'
    : catalogScreened
      ? 'catalog-screened-topics'
      : 'premeeting-topics-only';
  const planBytes = await readFile(join(directory, planName));
  const plan = JSON.parse(planBytes.toString('utf8'));
  check(
    plan.schemaVersion === 'fwb-topic-collection-plan-1' &&
      plan.evaluationContentAccess ===
        (minutesSeeded ? 'topics-only' : 'closed') &&
      plan.perCase.maxSourceHops === 1 &&
      plan.tracks.length > 0 &&
      plan.tracks.every(
        ({ id, topicSeeds }) =>
          typeof id === 'string' &&
          sourceId.test(id) &&
          topicSeeds.length > 0 &&
          topicSeeds.length <= plan.perCase.maxTopics &&
          topicSeeds.every(nonempty),
      ),
    'Invalid or open topic collection plan.',
  );
  const runs = [];
  for (const track of plan.tracks) {
    const caseDirectory = join(directory, track.id);
    const data = JSON.parse(
      await readFile(join(caseDirectory, 'case.json'), 'utf8'),
    );
    runs.push(
      await buildBeforeCase({
        caseDirectory,
        track,
        limits: plan.perCase,
        data,
        directOnly: values['direct-only'],
      }),
    );
  }
  check(
    new Set(runs.map(({ stats }) => stats.familyId)).size === runs.length,
    'Pilot cases must use separate families.',
  );
  const summary = {
    collectionDesign,
    phase: plan.phase,
    evaluationContentAccess: plan.evaluationContentAccess,
    planSha256: createHash('sha256').update(planBytes).digest('hex'),
    directOnly: values['direct-only'] === true,
    cases: runs.map(({ stats }) => stats),
  };
  if (values.out) {
    const cases = runs.map(({ input }) => input);
    // The current corpus is an unlabelled preparation pilot. No train/dev assignments are implied.
    const familySplits = Object.fromEntries(
      cases.map(({ snapshot }) => [snapshot.familyId, 'test']),
    );
    summary.manifest = resolve(values.out);
    await writeFile(
      summary.manifest,
      `${JSON.stringify(
        {
          collectionDesign,
          cases,
          familySplits,
          config: {
            model: values.model,
            evaluationSplit: 'test',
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
        },
        null,
        2,
      )}\n`,
      { flag: 'wx' },
    );
  }
  console.log(JSON.stringify(summary, null, 2));
}

await runCli(import.meta.url, main);
