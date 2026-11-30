import { semanticLinkMeasures } from './semantic-link-evaluation.mjs';

export const argumentScoreKinds = [
  'arguments',
  'endpoints',
  'anchors',
  'actor',
  'targetKind',
  'conditions',
  'relaxedAnchors',
  'relaxedArguments',
];

const targetKinds = new Set(['premise', 'inference', 'conclusion']);
const isString = (value) =>
  typeof value === 'string' && value.trim().length > 0;
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function normalizeLabel(value) {
  if (value === null) return null;
  if (!isString(value)) return undefined;
  const label = value
    .normalize('NFKC')
    .trim()
    .replace(/\s+/gu, ' ')
    .toLowerCase();
  return label === 'unknown' ? null : label;
}

function argument(record, visible) {
  if (!record || !Array.isArray(record.conditions)) return null;
  const { sourceId, targetId, sourceQuote, targetQuote } = record;
  const hasAnchor = (id, quote) =>
    isString(id) && isString(quote) && visible.get(id)?.includes(quote);
  if (
    sourceId === targetId ||
    !hasAnchor(sourceId, sourceQuote) ||
    !hasAnchor(targetId, targetQuote)
  )
    return null;

  const actor = normalizeLabel(record.actor);
  const targetKind = normalizeLabel(record.targetKind);
  if (
    actor === undefined ||
    (targetKind !== null && !targetKinds.has(targetKind)) ||
    !record.conditions.every(
      (condition) =>
        condition &&
        (condition.appliesTo === 'source' ||
          condition.appliesTo === 'target') &&
        hasAnchor(condition.sourceId, condition.quote),
    )
  )
    return null;

  const conditions = record.conditions
    .map(({ sourceId, quote, appliesTo }) => ({ sourceId, quote, appliesTo }))
    .sort(
      (a, b) =>
        compare(a.sourceId, b.sourceId) ||
        compare(a.quote, b.quote) ||
        compare(a.appliesTo, b.appliesTo),
    );
  if (
    new Set(conditions.map((condition) => JSON.stringify(condition))).size !==
    conditions.length
  ) {
    return null;
  }
  const locate = (id, quote) => {
    const text = visible.get(id);
    const offset = text.indexOf(quote);
    if (text.indexOf(quote, offset + 1) !== -1) return null;
    const start = Array.from(text.slice(0, offset)).length;
    return {
      documentId: id,
      start,
      end: start + Array.from(quote).length,
      quote,
    };
  };
  const result = {
    sourceId,
    targetId,
    sourceQuote,
    targetQuote,
    actor,
    targetKind,
    conditions,
  };
  Object.defineProperty(result, 'spans', {
    value: {
      source: locate(sourceId, sourceQuote),
      target: locate(targetId, targetQuote),
      conditions: conditions.map(({ sourceId, quote }) =>
        locate(sourceId, quote),
      ),
    },
  });
  return result;
}

function parseArguments(output, visible) {
  if (!Array.isArray(output?.arguments)) {
    throw new Error('Expected an object with an arguments array.');
  }
  return {
    arguments: output.arguments.map((record) => argument(record, visible)),
  };
}

export function parseSemanticArgumentOutput(text, sources) {
  if (typeof text !== 'string')
    throw new Error('Expected an adapter response containing text.');
  return parseArguments(
    JSON.parse(text),
    new Map(sources.map(({ id, text }) => [id, text])),
  );
}

export function prepareSemanticArgumentExample(output, sources) {
  const parsed = parseArguments(
    output,
    new Map(sources.map(({ id, text }) => [id, text])),
  );
  if (parsed.arguments.includes(null)) {
    throw new Error(
      'Development arguments must have valid fields and exact source anchors.',
    );
  }
  return parsed;
}

function pairKey(sides) {
  return JSON.stringify([...sides].sort(compare));
}

export function prepareSemanticArgumentGold(
  output,
  sources,
  evidenceSourceIds,
  maskedSourcePairs,
) {
  const evidence = new Set(evidenceSourceIds);
  const masked = new Set(maskedSourcePairs.map(pairKey));
  const parsed = parseArguments(
    output,
    new Map(
      sources
        .filter(({ id }) => evidence.has(id))
        .map(({ id, text }) => [id, text]),
    ),
  );
  if (parsed.arguments.includes(null)) {
    throw new Error(
      'Gold arguments must have valid fields and exact anchors in the fixed evidence.',
    );
  }
  if (
    parsed.arguments.some(
      ({ sourceId, targetId }) => !masked.has(pairKey([sourceId, targetId])),
    )
  ) {
    throw new Error(
      'Every gold argument endpoint pair must be explicitly masked.',
    );
  }
  if (
    new Set(parsed.arguments.map((record) => JSON.stringify(record))).size !==
    parsed.arguments.length
  ) {
    throw new Error('Duplicate gold argument record.');
  }
  return parsed;
}

const signatureFields = {
  arguments: ({ sourceQuote, targetQuote, actor, targetKind, conditions }) => [
    sourceQuote,
    targetQuote,
    actor,
    targetKind,
    conditions,
  ],
  endpoints: () => [],
  anchors: ({ sourceQuote, targetQuote }) => [sourceQuote, targetQuote],
  actor: ({ actor }) => [actor],
  targetKind: ({ targetKind }) => [targetKind],
  conditions: ({ conditions }) => [conditions],
};

function fieldScore(gold, predicted, field) {
  const signature = (record) =>
    JSON.stringify([
      record.sourceId,
      record.targetId,
      ...signatureFields[field](record),
    ]);
  const unmatched = new Map();
  for (const record of gold) {
    const key = signature(record);
    unmatched.set(key, (unmatched.get(key) ?? 0) + 1);
  }
  let tp = 0;
  let invalid = 0;
  for (const record of predicted) {
    if (record === null) {
      invalid += 1;
      continue;
    }
    const key = signature(record);
    const count = unmatched.get(key) ?? 0;
    if (count) {
      tp += 1;
      unmatched.set(key, count - 1);
    }
  }
  return semanticLinkMeasures({
    tp,
    fp: predicted.length - tp,
    fn: gold.length - tp,
    invalid,
  });
}

export function relaxedSpanMatch(left, right, threshold = 0.5) {
  if (!left || !right || left.documentId !== right.documentId) return false;
  if (
    ![left.start, left.end, right.start, right.end].every(
      Number.isSafeInteger,
    ) ||
    left.start < 0 ||
    right.start < 0 ||
    left.start >= left.end ||
    right.start >= right.end
  )
    return false;
  const overlap =
    Math.min(left.end, right.end) - Math.max(left.start, right.start);
  if (overlap <= 0) return false;
  const union =
    Math.max(left.end, right.end) - Math.min(left.start, right.start);
  return (
    overlap / union >= threshold ||
    overlap === Math.min(left.end - left.start, right.end - right.start)
  );
}

function pairCount(left, right, equal) {
  const owners = Array(right.length).fill(-1);
  const adjacency = left.map((item, i) =>
    right.flatMap((other, j) => (equal(item, other, i, j) ? [j] : [])),
  );
  const augment = (i, seen) => {
    for (const j of adjacency[i]) {
      if (seen.has(j)) continue;
      seen.add(j);
      if (owners[j] < 0 || augment(owners[j], seen)) {
        owners[j] = i;
        return true;
      }
    }
    return false;
  };
  return left.reduce((total, _, i) => total + Number(augment(i, new Set())), 0);
}

function relaxedFieldScore(gold, predicted, field) {
  const equivalent = (a, b) => {
    if (!b || a.sourceId !== b.sourceId || a.targetId !== b.targetId)
      return false;
    const anchors = ['source', 'target'].every(
      (side) =>
        a[`${side}Quote`] === b[`${side}Quote`] ||
        relaxedSpanMatch(a.spans?.[side], b.spans?.[side]),
    );
    if (!anchors || field === 'relaxedAnchors') return anchors;
    if (
      a.actor !== b.actor ||
      a.targetKind !== b.targetKind ||
      a.conditions.length !== b.conditions.length
    )
      return false;
    return (
      pairCount(
        a.conditions,
        b.conditions,
        (x, y, i, j) =>
          x.sourceId === y.sourceId &&
          x.appliesTo === y.appliesTo &&
          (x.quote === y.quote ||
            relaxedSpanMatch(a.spans?.conditions[i], b.spans?.conditions[j])),
      ) === a.conditions.length
    );
  };
  const tp = pairCount(gold, predicted, equivalent);
  return semanticLinkMeasures({
    tp,
    fp: predicted.length - tp,
    fn: gold.length - tp,
    invalid: predicted.filter((record) => record === null).length,
  });
}

export function scoreSemanticArgumentOutput(gold, parsed) {
  return Object.fromEntries(
    argumentScoreKinds.map((field) => [
      field,
      (field.startsWith('relaxed') ? relaxedFieldScore : fieldScore)(
        gold.arguments,
        parsed?.arguments ?? [],
        field,
      ),
    ]),
  );
}
