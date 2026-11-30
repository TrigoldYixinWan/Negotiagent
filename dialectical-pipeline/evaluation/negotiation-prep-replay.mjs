import { maximumWeightMatching } from '../../lib/sandbox/matching.ts';

// Callers keep the prep and gold snapshots immutable while their indexes are reused.
const preparedCache = new WeakMap();
const goldCache = new WeakMap();
const maxMatchingSize = 200;
const matchScores = new Set([0, 0.5, 1]);

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function id(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function indexRows(rows, name, validate) {
  check(Array.isArray(rows), name + ' must be an array.');
  const indexed = new Map();
  for (const row of rows) {
    check(
      row && id(row.id) && !indexed.has(row.id),
      name + ' must have unique IDs.',
    );
    indexed.set(row.id, validate(row) ?? row);
  }
  return indexed;
}

function checkedSourceIds(sourceIds, allowed, name) {
  check(
    Array.isArray(sourceIds) &&
      new Set(sourceIds).size === sourceIds.length &&
      sourceIds.every((sourceId) => allowed.has(sourceId)),
    name + ' must contain unique source IDs in its evidence scope.',
  );
  return new Set(sourceIds);
}

function mergePoint(target, point) {
  const previous = target.get(point.id);
  check(
    !previous || previous.topicId === point.topicId,
    'A repeated branch ID cannot have conflicting topics.',
  );
  target.set(point.id, {
    ...point,
    anchored: point.anchored || previous?.anchored || false,
  });
}

function prepare(prep) {
  check(
    prep && id(prep.caseId) && id(prep.snapshotId),
    'Preparation needs a case and snapshot ID.',
  );
  const previous = preparedCache.get(prep);
  if (previous) return previous;
  const sources = indexRows(prep.sources, 'Sources', (row) =>
    check(typeof row.text === 'string', 'Each source needs text.'),
  );
  const { maxCards, maxSources, maxBriefBytes } = prep.budgets ?? {};
  check(
    [maxCards, maxSources, maxBriefBytes].every(
      (value) => Number.isSafeInteger(value) && value >= 0,
    ) && maxBriefBytes >= Buffer.byteLength('[]'),
    'Budgets need nonnegative card and source caps and enough bytes for an empty brief.',
  );

  const atoms = new Map();
  const branches = new Map();
  const indexPoints = (rows, allowed, aggregate, isBranch) => {
    const name = isBranch ? 'Branches' : 'Atoms';
    const indexed = indexRows(rows, name, (row) => {
      checkedSourceIds(row.sourceIds, allowed, name);
      if (isBranch) {
        check(
          row.topicId === null || id(row.topicId),
          'Each branch needs a topic ID or null.',
        );
      }
    });
    return [...indexed.values()].map((row) => {
      const point = {
        id: row.id,
        anchored: row.sourceIds.length > 0,
        topicId: isBranch ? row.topicId : null,
      };
      mergePoint(aggregate, point);
      return point;
    });
  };
  const bundles = indexRows(prep.bundles, 'Bundles', (bundle) => {
    const allowed = checkedSourceIds(bundle.sourceIds, sources, 'Bundle');
    const { card } = bundle;
    check(
      allowed.size > 0 && typeof card?.text === 'string' && card.text.trim(),
      'Each bundle needs scoped sources and a nonempty card.',
    );
    return {
      sourceIds: [...allowed],
      text: card.text,
      atoms: indexPoints(card.atoms, allowed, atoms, false),
      branches: indexPoints(card.branches ?? [], allowed, branches, true),
      displayedPoints: card.displayedPoints ?? [],
    };
  });
  const result = {
    caseId: prep.caseId,
    snapshotId: prep.snapshotId,
    budgets: { maxCards, maxSources, maxBriefBytes },
    bundles,
    atoms,
    branches,
  };
  preparedCache.set(prep, result);
  return result;
}

function indexMatches(rows, points, references, pointField, referenceField) {
  check(Array.isArray(rows), 'Gold matching rows must be an array.');
  const indexed = new Map();
  for (const row of rows) {
    const pointId = row?.[pointField];
    const referenceId = row?.[referenceField];
    check(
      points.get(pointId)?.anchored &&
        references.has(referenceId) &&
        matchScores.has(row.score),
      'Gold matching rows must reference anchored points and known gold IDs, with a score of 0, 0.5, or 1.',
    );
    if (!indexed.has(pointId)) indexed.set(pointId, new Map());
    const pointMatches = indexed.get(pointId);
    check(
      !pointMatches.has(referenceId),
      'Duplicate pair in gold matching rows.',
    );
    pointMatches.set(referenceId, row.score);
  }
  return indexed;
}

function referenceFor(prepared, gold) {
  if (gold == null) return null;
  check(
    gold.caseId === prepared.caseId && gold.snapshotId === prepared.snapshotId,
    'Gold case or snapshot does not match the preparation.',
  );
  if (!goldCache.has(prepared)) goldCache.set(prepared, new WeakMap());
  const byGold = goldCache.get(prepared);
  const previous = byGold.get(gold);
  if (previous) return previous;
  const issues = indexRows(gold.issues ?? [], 'Gold issues', () => {});
  const questions = indexRows(gold.questions ?? [], 'Gold questions', (row) =>
    check(id(row.side), 'Each gold question needs a side label.'),
  );
  check(
    !issues.size || Array.isArray(gold.issueMatches),
    'Gold issues require an explicit issueMatches array.',
  );
  check(
    !questions.size || Array.isArray(gold.questionMatches),
    'Gold questions require an explicit questionMatches array.',
  );
  check(
    issues.size <= maxMatchingSize && questions.size <= maxMatchingSize,
    'Gold supports at most 200 issues and 200 questions.',
  );
  const disputes = new Map();
  let disputeTurns = 0;
  check(Array.isArray(gold.disputes ?? []), 'Gold disputes must be an array.');
  for (const row of gold.disputes ?? []) {
    check(
      id(row?.topicId) &&
        !disputes.has(row.topicId) &&
        Number.isFinite(row.turnCount) &&
        row.turnCount >= 0,
      'Gold disputes need unique topic IDs and finite nonnegative turn counts.',
    );
    disputes.set(row.topicId, row.turnCount);
    disputeTurns += row.turnCount;
  }
  check(
    Number.isFinite(disputeTurns),
    'Total gold dispute turns must be finite.',
  );
  const result = {
    issues,
    questions,
    disputes,
    disputeTurns,
    issueMatches: indexMatches(
      gold.issueMatches ?? [],
      prepared.atoms,
      issues,
      'atomId',
      'issueId',
    ),
    questionMatches: indexMatches(
      gold.questionMatches ?? [],
      prepared.branches,
      questions,
      'branchId',
      'questionId',
    ),
  };
  byGold.set(gold, result);
  return result;
}

function scoreMatching(selected, indexed, frozenMatches, bySide = false) {
  if (!indexed.size) return null;
  check(
    selected.size <= maxMatchingSize,
    'A brief supports at most 200 selected points per matching dimension.',
  );
  const references = [...indexed.values()];
  const points = [...selected.values()].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  const matrix = points.map(({ id: pointId, anchored }) =>
    references.map(({ id: goldId }) =>
      anchored ? (frozenMatches.get(pointId)?.get(goldId) ?? 0) : 0,
    ),
  );
  const matches = maximumWeightMatching(matrix, references.length, 0.5);
  const credit = matches.reduce((sum, match) => sum + match.score, 0);
  const result = {
    prepared: selected.size,
    gold: references.length,
    credit,
    precision: selected.size ? credit / selected.size : null,
    recall: credit / references.length,
    f1: (2 * credit) / (selected.size + references.length),
  };
  if (bySide) {
    const totals = new Map();
    const sideCredit = new Map();
    for (const { side } of references)
      totals.set(side, (totals.get(side) ?? 0) + 1);
    for (const { referenceIndex, score } of matches) {
      const side = references[referenceIndex].side;
      sideCredit.set(side, (sideCredit.get(side) ?? 0) + score);
    }
    result.recallBySide = Object.fromEntries(
      [...totals].map(([side, count]) => [
        side,
        (sideCredit.get(side) ?? 0) / count,
      ]),
    );
  }
  return result;
}

function scoreAllocation(branches, { disputes, disputeTurns }) {
  if (!disputeTurns) return null;
  const byTopic = new Map();
  let unallocated = 0;
  let offTopic = 0;
  for (const branch of branches.values()) {
    if (!branch.anchored || branch.topicId === null) {
      unallocated += 1;
    } else if (!disputes.get(branch.topicId)) {
      offTopic += 1;
    } else {
      byTopic.set(branch.topicId, (byTopic.get(branch.topicId) ?? 0) + 1);
    }
  }
  let overlap = 0;
  for (const [topic, count] of byTopic) {
    overlap += Math.min(
      count / branches.size,
      disputes.get(topic) / disputeTurns,
    );
  }
  return {
    overlap: Math.min(overlap, 1),
    preparedBranches: branches.size,
    disputeTurns,
    unallocatedShare: branches.size ? unallocated / branches.size : null,
    offTopicShare: branches.size ? offTopic / branches.size : null,
  };
}

export function scorePreparationDiagnostics({
  points,
  content,
  sources,
  reference = null,
  hotspotScope = 'substantive',
}) {
  check(
    typeof content === 'string',
    'Diagnostics need the actual displayed text.',
  );
  check(
    ['substantive', 'all_points'].includes(hotspotScope),
    'Unknown hotspot scoring scope.',
  );
  const sourceText = new Map(
    sources.map(({ id: sourceId, text }) => [sourceId, [...text]]),
  );
  const selected = indexRows(points, 'Displayed points', (point) => {
    check(
      Array.isArray(point.anchors),
      'Each displayed point needs an anchor list.',
    );
  });
  check(
    selected.size <= maxMatchingSize,
    'At most 200 displayed points are supported.',
  );
  const ratings = indexRows(
    reference?.assessments ?? [],
    'Assessments',
    (rating) => {
      check(
        ['grounded', 'actionable', 'concise', 'reasonableContingency'].every(
          (key) =>
            rating[key] === undefined || typeof rating[key] === 'boolean',
        ),
        'Assessments must be boolean when specified.',
      );
    },
  );
  const anchors = new Set();
  const documentsByCard = new Map();
  let verificationUnits = 0;
  const judged = [...selected.values()].map((point) => {
    const valid = (anchor) => {
      const text = sourceText.get(anchor?.documentId);
      return (
        !!text &&
        Number.isSafeInteger(anchor.start) &&
        Number.isSafeInteger(anchor.end) &&
        anchor.start >= 0 &&
        anchor.end > anchor.start &&
        anchor.end <= text.length &&
        text.slice(anchor.start, anchor.end).join('') === anchor.quote
      );
    };
    let invalid = Boolean(point.invalidCitations);
    let locatable = false;
    const cardId = point.cardId ?? point.id;
    if (!documentsByCard.has(cardId)) documentsByCard.set(cardId, new Set());
    const documentOrder = documentsByCard.get(cardId);
    for (const anchor of point.anchors) {
      if (!valid(anchor)) {
        invalid = true;
        continue;
      }
      locatable = true;
      const { documentId, start, end } = anchor;
      anchors.add(JSON.stringify([documentId, start, end]));
      documentOrder.add(documentId);
    }
    if (point.requiresVerification === true) verificationUnits += 1;
    const rating = ratings.get(point.id);
    const ambiguity = Boolean(point.ambiguousCitations);
    const grounded = invalid || !locatable ? false : rating?.grounded;
    return {
      id: point.id,
      cardId,
      isGenericPrompt: Boolean(point.isGenericPrompt),
      grounded,
      ambiguity,
      invalid,
      actionable: rating?.actionable,
      concise: rating?.concise,
      reasonableContingency: rating?.reasonableContingency,
    };
  });
  let documentHops = 0;
  let previousDocument;
  for (const documents of documentsByCard.values()) {
    for (const documentId of documents) {
      if (previousDocument !== undefined && previousDocument !== documentId)
        documentHops += 1;
      previousDocument = documentId;
    }
  }
  let hotspotCoverage = null;
  let matched = new Set();
  if (reference?.hotspots?.length) {
    const hotspots = [
      ...indexRows(reference.hotspots, 'Hotspots', ({ weight }) => {
        check(
          Number.isFinite(weight) && weight > 0,
          'Hotspot weights must be positive finite numbers.',
        );
      }).values(),
    ];
    const hotspotIds = new Set(hotspots.map(({ id: key }) => key));
    const allowed = new Map();
    const relatedPointIds = new Set();
    check(
      Array.isArray(reference.hotspotMatches),
      'A hotspot reference needs a frozen match list.',
    );
    for (const row of reference.hotspotMatches) {
      check(
        id(row?.atomId) &&
          hotspotIds.has(row.hotspotId) &&
          (row.score === 0 || row.score === 1),
        'Hotspot links need atomic binary match scores.',
      );
      const key = JSON.stringify([row.atomId, row.hotspotId]);
      check(!allowed.has(key), 'Duplicate hotspot link.');
      allowed.set(key, row.score);
      if (row.score === 1) relatedPointIds.add(row.atomId);
    }
    const coveragePoints =
      hotspotScope === 'substantive'
        ? judged.filter((point) => !point.isGenericPrompt)
        : judged;
    const scale = Math.max(...hotspots.map(({ weight }) => weight));
    const matrix = coveragePoints.map((point) =>
      hotspots.map(({ id: key, weight }) =>
        point.grounded === true &&
        allowed.get(JSON.stringify([point.id, key])) === 1
          ? weight / scale
          : 0,
      ),
    );
    const links = maximumWeightMatching(
      matrix,
      hotspots.length,
      Number.MIN_VALUE,
    );
    matched = new Set(
      links.map(({ assistantIndex }) => coveragePoints[assistantIndex].id),
    );
    const precision = coveragePoints.length
      ? links.length / coveragePoints.length
      : 0;
    const weightedRecall =
      links.reduce((sum, { score }) => sum + score, 0) /
      hotspots.reduce((sum, { weight }) => sum + weight / scale, 0);
    const groundedRelevantPointCount = coveragePoints.filter(
      (point) => point.grounded === true && relatedPointIds.has(point.id),
    ).length;
    const cardIds = [...new Set(coveragePoints.map(({ cardId }) => cardId))];
    const cardPrecision = cardIds.length
      ? Math.min(cardIds.length, links.length) / cardIds.length
      : 0;
    const cardF1 =
      cardPrecision + weightedRecall
        ? (2 * cardPrecision * weightedRecall) / (cardPrecision + weightedRecall)
        : 0;
    hotspotCoverage = {
      precision,
      weightedRecall,
      f1:
        precision + weightedRecall
          ? (2 * precision * weightedRecall) / (precision + weightedRecall)
          : 0,
      cardPrecision,
      cardF1,
      matched: links.length,
      referenceCount: hotspots.length,
      displayedCount: coveragePoints.length,
      allDisplayedCount: judged.length,
      cardCount: cardIds.length,
      groundedRelevantPointCount,
      groundedRelevantPointRate: coveragePoints.length
        ? groundedRelevantPointCount / coveragePoints.length
        : 0,
      unjudgedCount: coveragePoints.filter((point) => point.grounded === undefined)
        .length,
    };
  }
  const proportions = (rows, field) => {
    const assessed = rows.filter((row) => typeof row[field] === 'boolean');
    const passed = assessed.filter((row) => row[field]).length;
    return {
      rate: assessed.length ? passed / assessed.length : null,
      passed,
      assessed: assessed.length,
      unjudged: rows.length - assessed.length,
    };
  };
  const faithfulness = proportions(judged, 'grounded');
  const unmatched = judged.filter(
    (point) => point.grounded === true && !matched.has(point.id),
  );
  const contingencies = hotspotCoverage
    ? proportions(unmatched, 'reasonableContingency')
    : null;
  return {
    hotspotCoverage,
    citationDiagnostics: {
      ambiguousPoints: judged.filter((point) => point.ambiguity).length,
      invalidPoints: judged.filter((point) => point.invalid).length,
    },
    effectiveResponse: {
      faithfulness,
      actionableSpecificity: proportions(judged, 'actionable'),
      conciseness: proportions(judged, 'concise'),
    },
    cognitiveOverhead: {
      misleadingNoiseRate:
        faithfulness.rate === null ? null : 1 - faithfulness.rate,
      nonContingencyRedundancyRate:
        contingencies?.rate == null ? null : 1 - contingencies.rate,
      redundancyAssessed: contingencies?.assessed ?? 0,
      displayTextBytes: Buffer.byteLength(content),
      verificationUnits,
      documentHops,
      distinctEvidenceSpans: anchors.size,
    },
  };
}

export function scorePreparationSet(prep, gold, bundleIds, options = {}) {
  const prepared = prepare(prep);
  const reference = referenceFor(prepared, gold);
  check(
    Array.isArray(bundleIds) &&
      new Set(bundleIds).size === bundleIds.length &&
      bundleIds.every((bundleId) => prepared.bundles.has(bundleId)),
    'Selection must contain unique, known bundle IDs.',
  );
  check(
    bundleIds.length <= prepared.budgets.maxCards,
    'Selection exceeds the card budget.',
  );
  const sourceIds = new Set();
  const atoms = new Map();
  const branches = new Map();
  const texts = [];
  for (const bundleId of bundleIds) {
    const bundle = prepared.bundles.get(bundleId);
    texts.push(bundle.text);
    for (const sourceId of bundle.sourceIds) sourceIds.add(sourceId);
    for (const atom of bundle.atoms) mergePoint(atoms, atom);
    for (const branch of bundle.branches) mergePoint(branches, branch);
  }
  check(
    sourceIds.size <= prepared.budgets.maxSources,
    'Selection exceeds the distinct source budget.',
  );
  const briefBytes = Buffer.byteLength(JSON.stringify(texts));
  check(
    briefBytes <= prepared.budgets.maxBriefBytes,
    'Rendered brief exceeds the UTF-8 byte budget.',
  );
  const diagnosticPoints = new Map();
  for (const bundleId of prep.diagnosticsSchema ? bundleIds : []) {
    for (const point of prepared.bundles.get(bundleId).displayedPoints) {
      if (!diagnosticPoints.has(point.id))
        diagnosticPoints.set(point.id, point);
    }
  }
  return {
    caseId: prepared.caseId,
    snapshotId: prepared.snapshotId,
    bundleIds: [...bundleIds],
    costs: { cards: bundleIds.length, sources: sourceIds.size, briefBytes },
    relevance: reference
      ? scoreMatching(atoms, reference.issues, reference.issueMatches)
      : null,
    explanation: reference
      ? scoreMatching(
          branches,
          reference.questions,
          reference.questionMatches,
          true,
        )
      : null,
    allocation: reference ? scoreAllocation(branches, reference) : null,
    ...(prep.diagnosticsSchema
      ? {
          diagnostics: scorePreparationDiagnostics({
            points: [...diagnosticPoints.values()],
            content: texts.join('\n\n'),
            sources: prep.sources,
            reference: gold?.diagnostics ?? null,
            hotspotScope: options.hotspotScope ?? 'substantive',
          }),
        }
      : {}),
  };
}
