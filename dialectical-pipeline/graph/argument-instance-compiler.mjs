import { createHash } from 'node:crypto';
import { codePointSlice } from '../../public/graded/adapter.mjs';

const linkTypes = new Set([
  'rejection',
  'condition',
  'explanation',
  'answer',
  'agreement',
  'contradiction',
  'incompatible_requirements',
]);
const symmetricTypes = new Set(['contradiction', 'incompatible_requirements']);
const targetKinds = new Set(['premise', 'inference', 'conclusion']);
const outcomes = new Set(['linked', 'none', 'unresolved']);
const bindings = new Set(['source', 'target']);
const maxLinksPerItem = 4;

class InvalidArgumentBatch extends Error {}

function check(condition, description) {
  if (!condition)
    throw new InvalidArgumentBatch(
      'Invalid argument batch: ' + description + '.',
    );
}

function nonempty(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function compare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function spanKey({ sentence_id, start, end }) {
  return JSON.stringify([sentence_id, start, end]);
}

function resolveAnchor(sources, id, quote) {
  check(
    nonempty(quote) && sources.has(id),
    'expected a quote in an allowed source',
  );
  const text = sources.get(id);
  const offset = text.indexOf(quote);
  check(
    offset >= 0 && text.indexOf(quote, offset + 1) === -1,
    'quote must occur exactly once in its source',
  );
  const start = Array.from(text.slice(0, offset)).length;
  const end = start + Array.from(quote).length;
  check(
    codePointSlice(text, start, end) === quote,
    'quote must align to Unicode code points',
  );
  return { sentence_id: id, start, end, quote };
}

function prepareBatch(batch) {
  check(
    Array.isArray(batch?.sources) && Array.isArray(batch.items),
    'expected items and sources arrays',
  );
  const sources = new Map();
  for (const source of batch.sources) {
    check(
      nonempty(source?.id) &&
        typeof source.text === 'string' &&
        !sources.has(source.id),
      'expected unique source IDs and text',
    );
    sources.set(source.id, source.text);
  }
  const candidatesBySource = new Map();
  for (const item of batch.items) {
    check(
      item &&
        sources.has(item.sourceId) &&
        !candidatesBySource.has(item.sourceId),
      'expected unique focal IDs in supplied sources',
    );
    check(
      Array.isArray(item.candidateIds) &&
        new Set(item.candidateIds).size === item.candidateIds.length &&
        item.candidateIds.every(
          (id) => id !== item.sourceId && sources.has(id),
        ),
      'expected unique, nonfocal candidate IDs in supplied sources',
    );
    candidatesBySource.set(item.sourceId, new Set(item.candidateIds));
  }
  return { sources, candidatesBySource };
}

function compileLink(link, from, candidates, sources) {
  check(
    link && linkTypes.has(link.type) && candidates.has(link.targetId),
    'link type or target is outside the focal shortlist',
  );
  const { type, targetId: to, actor, targetKind } = link;
  const directed = !symmetricTypes.has(type);
  check(directed || actor === null, 'symmetric links cannot specify an actor');
  check(
    targetKind === null ||
      (type === 'rejection' && targetKinds.has(targetKind)),
    'only a rejection may have an explicit target kind',
  );
  const sourceAnchor = resolveAnchor(sources, from, link.sourceQuote);
  const targetAnchor = resolveAnchor(sources, to, link.targetQuote);
  const focalAnchor = (reference) => {
    check(
      reference &&
        (reference.sourceId === from || candidates.has(reference.sourceId)),
      'actor or condition evidence is outside its focal shortlist',
    );
    return resolveAnchor(sources, reference.sourceId, reference.quote);
  };

  let actorEvidence = [];
  if (actor !== null) {
    check(
      nonempty(actor?.label),
      'actor must have a label and evidence or be null',
    );
    actorEvidence = [focalAnchor(actor)];
  }
  check(Array.isArray(link.conditions), 'expected a conditions array');
  const conditionAnchors = link.conditions
    .map((condition) => {
      check(
        bindings.has(condition?.appliesTo),
        'condition must bind to the source or target',
      );
      return { appliesTo: condition.appliesTo, anchor: focalAnchor(condition) };
    })
    .sort(
      (a, b) =>
        compare(spanKey(a.anchor), spanKey(b.anchor)) ||
        compare(a.appliesTo, b.appliesTo),
    );
  const conditions = conditionAnchors.map(({ appliesTo, anchor }) => ({
    ...anchor,
    applies_to: appliesTo,
  }));
  check(
    new Set(conditions.map((condition) => JSON.stringify(condition))).size ===
      conditions.length,
    'duplicate condition span and binding',
  );
  const evidence = [
    ...new Map(
      [
        sourceAnchor,
        targetAnchor,
        ...actorEvidence,
        ...conditionAnchors.map(({ anchor }) => anchor),
      ].map((anchor) => [spanKey(anchor), anchor]),
    ).values(),
  ];
  const evidenceIds = [
    ...new Set(evidence.map(({ sentence_id }) => sentence_id)),
  ];
  const digest = createHash('sha256')
    .update(
      JSON.stringify([type, spanKey(sourceAnchor), spanKey(targetAnchor)]),
    )
    .digest('hex');
  return {
    id: 'onepass:' + digest,
    from,
    to,
    type,
    directed,
    status: 'resolved',
    source_anchor: sourceAnchor,
    target_anchor: targetAnchor,
    actor: actor?.label ?? null,
    actor_evidence: actorEvidence,
    target_kind: targetKind,
    conditions,
    scope_ids: [...evidenceIds],
    evidence_ids: evidenceIds,
    evidence,
  };
}

function compileFocal(item, candidates, sources) {
  const { sourceId, status, links } = item;
  try {
    check(
      outcomes.has(status) && Array.isArray(links),
      'expected a focal status and links array',
    );
    check(
      status === 'linked'
        ? links.length > 0 && links.length <= maxLinksPerItem
        : links.length === 0,
      'linked items need one to four links and abstentions need none',
    );
    const instances = links.map((link) =>
      compileLink(link, sourceId, candidates, sources),
    );
    check(
      new Set(instances.map(({ id }) => id)).size === instances.length,
      'duplicate instance for the same type and anchors',
    );
    return { status, instances };
  } catch (error) {
    if (!(error instanceof InvalidArgumentBatch)) throw error;
    return { status: 'failed', instances: [] };
  }
}

export function compileArgumentBatch(batch, text) {
  const { sources, candidatesBySource } = prepareBatch(batch);
  check(typeof text === 'string', 'expected JSON model output');
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Invalid argument batch: model output is not JSON.');
  }
  check(
    Array.isArray(parsed?.items) &&
      parsed.items.length === candidatesBySource.size,
    'expected one outcome for every focal item',
  );
  const bySource = new Map();
  for (const item of parsed.items) {
    check(
      item &&
        candidatesBySource.has(item.sourceId) &&
        !bySource.has(item.sourceId),
      'unexpected or duplicate focal outcome',
    );
    bySource.set(item.sourceId, item);
  }
  const counts = {
    items: candidatesBySource.size,
    linked: 0,
    none: 0,
    unresolved: 0,
    failed: 0,
    links: 0,
  };
  const focalOutcomes = [];
  const argumentInstances = [];
  for (const [sourceId, candidates] of candidatesBySource) {
    const { status, instances } = compileFocal(
      bySource.get(sourceId),
      candidates,
      sources,
    );
    argumentInstances.push(...instances);
    focalOutcomes.push({ sourceId, status });
    counts[status] += 1;
  }
  counts.links = argumentInstances.length;
  return {
    argumentInstances: argumentInstances.sort((a, b) => compare(a.id, b.id)),
    counts,
    outcomes: focalOutcomes,
  };
}
