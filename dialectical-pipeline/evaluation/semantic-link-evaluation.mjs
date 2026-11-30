const conflictTypes = new Set([
  'contradiction',
  'incompatible_requirements',
  'disagreement',
]);
const rebuttalTargets = new Set(['premise', 'inference', 'conclusion']);

function isRequiredString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function compareStrings(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function entries(output) {
  if (
    !output ||
    !Array.isArray(output.conflicts) ||
    !Array.isArray(output.rebuttals)
  ) {
    throw new Error('Expected an object with conflicts and rebuttals arrays.');
  }
  return output;
}

function attachEvidence(record, core, anchors, visible) {
  if (
    !Array.isArray(record.evidenceIds) ||
    !record.evidenceIds.every(isRequiredString)
  ) {
    return null;
  }
  if (
    !anchors.every(
      ([id, quote]) => isRequiredString(id) && isRequiredString(quote),
    )
  ) {
    return null;
  }
  if (
    visible &&
    (!anchors.every(([id, quote]) => visible.get(id)?.includes(quote)) ||
      !record.evidenceIds.every((id) => visible.has(id)))
  ) {
    return null;
  }
  return { key: JSON.stringify(core), evidence: new Set(record.evidenceIds) };
}

function conflict(record, visible) {
  if (!record || !conflictTypes.has(record.type)) return null;
  const anchors = [
    [record.left, record.leftQuote],
    [record.right, record.rightQuote],
  ];
  const sides = anchors.map((side) => JSON.stringify(side));
  if (record.type !== 'disagreement') sides.sort(compareStrings);
  return attachEvidence(record, [record.type, ...sides], anchors, visible);
}

function rebuttal(record, visible) {
  if (!record || !rebuttalTargets.has(record.target)) return null;
  const anchors = [
    [record.from, record.fromQuote],
    [record.to, record.targetQuote],
  ];
  return attachEvidence(record, [record.target, ...anchors], anchors, visible);
}

export function prepareSemanticLinkGold(gold, sources, allowedSourceIds) {
  const output = entries(gold);
  const allowed = new Set(allowedSourceIds);
  const visible = new Map(
    sources
      .filter(({ id }) => allowed.has(id))
      .map(({ id, text }) => [id, text]),
  );
  const conflicts = output.conflicts.map((record) => conflict(record, visible));
  const rebuttals = output.rebuttals.map((record) => rebuttal(record, visible));
  if (conflicts.includes(null) || rebuttals.includes(null)) {
    throw new Error(
      'Gold records must have valid types, allowed source IDs, and exact anchors.',
    );
  }
  for (const records of [conflicts, rebuttals]) {
    const signatures = new Set(
      records.map(({ key, evidence }) =>
        JSON.stringify([key, [...evidence].sort(compareStrings)]),
      ),
    );
    if (signatures.size !== records.length)
      throw new Error('Duplicate gold record.');
  }
  return { conflicts, rebuttals };
}

export function parseSemanticLinkOutput(text, sources) {
  if (typeof text !== 'string')
    throw new Error('Expected an adapter response containing text.');
  const output = entries(JSON.parse(text));
  const visible = new Map(
    sources.map(({ id, text: sourceText }) => [id, sourceText]),
  );
  return {
    conflicts: output.conflicts.map((record) => conflict(record, visible)),
    rebuttals: output.rebuttals.map((record) => rebuttal(record, visible)),
  };
}

function matchingCount(gold, predictions) {
  const matches = new Map();
  const candidates = gold.map((reference) =>
    predictions.flatMap((prediction, index) =>
      prediction?.key === reference.key &&
      [...reference.evidence].every((id) => prediction.evidence.has(id))
        ? [index]
        : [],
    ),
  );

  function assign(referenceIndex, seen) {
    for (const index of candidates[referenceIndex]) {
      if (seen.has(index)) continue;
      seen.add(index);
      if (!matches.has(index) || assign(matches.get(index), seen)) {
        matches.set(index, referenceIndex);
        return true;
      }
    }
    return false;
  }

  for (const [index] of gold.entries()) assign(index, new Set());
  return matches.size;
}

export function semanticLinkMeasures({ tp, fp, fn, invalid }) {
  const predicted = tp + fp;
  const gold = tp + fn;
  return {
    tp,
    fp,
    fn,
    invalid,
    precision: predicted ? tp / predicted : null,
    recall: gold ? tp / gold : null,
    f1: predicted + gold ? (2 * tp) / (predicted + gold) : null,
  };
}

function scoreRecords(gold, predictions) {
  const tp = matchingCount(gold, predictions);
  return semanticLinkMeasures({
    tp,
    fp: predictions.length - tp,
    fn: gold.length - tp,
    invalid: predictions.filter((record) => record === null).length,
  });
}

export function scoreSemanticLinkOutput(gold, parsed) {
  return {
    conflicts: scoreRecords(gold.conflicts, parsed?.conflicts ?? []),
    rebuttals: scoreRecords(gold.rebuttals, parsed?.rebuttals ?? []),
  };
}
