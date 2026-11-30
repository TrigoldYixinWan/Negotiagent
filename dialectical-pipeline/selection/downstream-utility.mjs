import { scorePreparationSet } from '../evaluation/negotiation-prep-replay.mjs';

const overheadFields = [
  'displayTextBytes',
  'verificationUnits',
  'documentHops',
];

function check(condition, message) {
  if (!condition) throw new Error(message);
}

/** Reject references for any case outside train before constructing policy episodes. */
export function trainUtilityReferences(artifact, trainSnapshots) {
  return selectionUtilityReferences(artifact, trainSnapshots, 'train');
}

export function selectionUtilityReferences(artifact, splitSnapshots, split) {
  if (!artifact) return { bySnapshot: new Map(), calibration: null };
  check(
    ['train', 'dev'].includes(split) &&
      (artifact.schemaVersion === `${split}-downstream-utility-1` ||
        (split === 'dev' &&
          artifact.schemaVersion === 'train-downstream-utility-1')) &&
      artifact.bySnapshot &&
      typeof artifact.bySnapshot === 'object' &&
      !Array.isArray(artifact.bySnapshot),
    `Expected a separate ${split}-downstream-utility-1 reference artifact.`,
  );
  const snapshots = new Map(
    splitSnapshots.map((snapshot) => [snapshot.snapshotId, snapshot]),
  );
  const bySnapshot = new Map(Object.entries(artifact.bySnapshot));
  for (const [id, reference] of bySnapshot) {
    const snapshot = snapshots.get(id);
    check(
      snapshot,
      `Downstream utility references must belong exclusively to ${split} families.`,
    );
    check(
      reference?.snapshotId === id &&
        reference.caseId === snapshot.caseId &&
        reference.familyId === snapshot.familyId &&
        typeof reference.sourceSha256 === 'string',
      'Training reference identity does not match its snapshot.',
    );
  }
  if (!bySnapshot.size) return { bySnapshot, calibration: null };
  const calibration = Object.fromEntries(
    overheadFields.map((field) => {
      const scale = artifact.calibration?.[field];
      check(
        Number.isFinite(scale) && scale > 0,
        `A positive ${split} calibration scale is required for ${field}.`,
      );
      return [field, scale];
    }),
  );
  return { bySnapshot, calibration: Object.freeze(calibration) };
}

export function downstreamUtilityScore({
  hotspotCoverage,
  effectiveResponse,
  cognitiveOverhead,
}) {
  return 2.5 * hotspotCoverage + 0.5 * effectiveResponse - 0.5 * cognitiveOverhead;
}

export function budgetCalibrationFloor(budgets) {
  return {
    displayTextBytes:
      Number.isFinite(budgets?.maxBriefBytes) && budgets.maxBriefBytes > 2
        ? budgets.maxBriefBytes
        : 1,
    verificationUnits:
      Number.isFinite(budgets?.maxCards) && budgets.maxCards > 0
        ? Math.max(4, budgets.maxCards * 2)
        : 4,
    documentHops:
      Number.isFinite(budgets?.maxSources) && budgets.maxSources > 0
        ? Math.max(4, budgets.maxSources)
        : 4,
  };
}

/** Construct one scoring callback over frozen outputs. Sampled trajectories never make model calls. */
export function prepareDownstreamUtility({
  prep,
  view,
  bundleIdByAlias,
  reference,
  calibration,
}) {
  const evaluate = prepareDownstreamUtilityMetrics({
    prep,
    view,
    bundleIdByAlias,
    reference,
    calibration,
  });
  return (terminal) => downstreamUtilityScore(evaluate(terminal));
}

export function prepareDownstreamUtilityMetrics({
  prep,
  view,
  bundleIdByAlias,
  reference,
  calibration,
}) {
  check(
    reference.sourceSha256 === prep.sourceSha256 &&
      reference.snapshotId === prep.snapshotId &&
      reference.caseId === prep.caseId &&
      reference.familyId === prep.familyId,
    'Training reference does not match the sealed evidence digest.',
  );
  check(
    Array.isArray(reference.hotspots) &&
      reference.hotspots.length <= 200 &&
      reference.hotspots.every(
        (row) =>
          typeof row?.id === 'string' &&
          row.id.trim() &&
          Number.isFinite(row.weight) &&
          row.weight > 0,
      ) &&
      new Set(reference.hotspots.map(({ id }) => id)).size ===
        reference.hotspots.length &&
      Array.isArray(reference.assessments) &&
      Array.isArray(reference.hotspotMatches),
    'Invalid independent downstream reference.',
  );
  check(
    calibration &&
      overheadFields.every(
        (field) =>
          Number.isFinite(calibration[field]) && calibration[field] > 0,
      ),
    'Downstream utility requires calibrated overhead scales.',
  );
  const rows = new Map(prep.bundles.map((bundle) => [bundle.id, bundle]));
  const admitted = new Set(
    view.bundles
      .filter(({ blockedReasons }) => !blockedReasons.length)
      .map(({ id }) => id),
  );
  const knownPoints = new Set(
    prep.bundles.flatMap(({ card }) =>
      card.displayedPoints.map(({ id }) => id),
    ),
  );
  const assessments = new Map();
  for (const row of reference.assessments) {
    check(
      knownPoints.has(row?.id) &&
        !assessments.has(row.id) &&
        typeof row.grounded === 'boolean' &&
        typeof row.actionable === 'boolean',
      'Training point ratings need unique known IDs and independent boolean judgments.',
    );
    assessments.set(row.id, row);
  }
  const hotspotIds = new Set(reference.hotspots.map(({ id }) => id));
  const matchedPairs = new Set();
  for (const row of reference.hotspotMatches) {
    const key = JSON.stringify([row?.atomId, row?.hotspotId]);
    check(
      knownPoints.has(row?.atomId) &&
        hotspotIds.has(row.hotspotId) &&
        (row.score === 0 || row.score === 1) &&
        !matchedPairs.has(key),
      'Invalid training hotspot match.',
    );
    matchedPairs.add(key);
  }
  for (const alias of admitted) {
    const row = rows.get(bundleIdByAlias[alias]);
    check(
      row && row.card.displayedPoints.every(({ id }) => assessments.has(id)),
      'Every selectable training point needs a frozen downstream assessment.',
    );
  }
  const gold = {
    caseId: prep.caseId,
    snapshotId: prep.snapshotId,
    diagnostics: structuredClone({
      hotspots: reference.hotspots,
      assessments: reference.assessments,
      hotspotMatches: reference.hotspotMatches,
    }),
  };
  const sortedWeights = reference.hotspots
    .map(({ weight }) => weight)
    .sort((left, right) => right - left);
  const totalHotspotWeight = sortedWeights.reduce((sum, weight) => sum + weight, 0);
  const budgetCap = Math.min(
    sortedWeights.length,
    Math.max(1, prep.budgets?.maxCards ?? sortedWeights.length),
  );
  const budgetHotspotWeight = sortedWeights
    .slice(0, budgetCap)
    .reduce((sum, weight) => sum + weight, 0);
  const budgetFloor = budgetCalibrationFloor(prep.budgets);
  const effectiveCalibration = Object.fromEntries(
    overheadFields.map((field) => [
      field,
      Math.max(calibration[field], budgetFloor[field]),
    ]),
  );
  return ({ snapshotId, bundleIds }) => {
    check(
      snapshotId === prep.snapshotId &&
        bundleIds.every((id) => admitted.has(id)),
      'Training rollout includes an unknown snapshot or unauthorized bundle.',
    );
    if (!bundleIds.length) {
      return {
        hotspotCoverage: 0,
        effectiveResponse: 0,
        cognitiveOverhead: 0,
      };
    }
    const realBundleIds = bundleIds.map((id) => bundleIdByAlias[id]);
    const { diagnostics } = scorePreparationSet(prep, gold, realBundleIds);
    const { hotspotCoverage, effectiveResponse, cognitiveOverhead } =
      diagnostics;
    const matchedWeight =
      (hotspotCoverage?.weightedRecall ?? 0) * totalHotspotWeight;
    const budgetRecall =
      budgetHotspotWeight > 0
        ? Math.min(1, matchedWeight / budgetHotspotWeight)
        : 0;
    const cardPrecision = realBundleIds.length
      ? Math.min(realBundleIds.length, hotspotCoverage?.matched ?? 0) /
        realBundleIds.length
      : 0;
    const budgetF1 =
      cardPrecision + budgetRecall > 0
        ? (2 * cardPrecision * budgetRecall) / (cardPrecision + budgetRecall)
        : 0;
    const response =
      0.75 * (effectiveResponse.faithfulness.rate ?? 0) +
      0.25 * (effectiveResponse.actionableSpecificity.rate ?? 0);
    const load =
      overheadFields.reduce(
        (sum, field) =>
          sum +
          Math.min(1, cognitiveOverhead[field] / effectiveCalibration[field]),
        0,
      ) / overheadFields.length;
    return {
      hotspotCoverage: budgetF1,
      effectiveResponse: response,
      cognitiveOverhead: load,
    };
  };
}
