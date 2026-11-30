import { createHash } from 'node:crypto';
import {
  buildDialecticalGraph,
  sealDialecticalSnapshot,
  validateDialecticalSnapshot,
} from '../graph/dialectical-graph.mjs';
import {
  assertAssistanceFamily,
  preparationReplayInput,
  prepareDialecticalBundles,
} from '../pipeline.mjs';
import { validateSubgraphControlView } from './subgraph-selector.mjs';

const cacheVersion = 'selection-frozen-candidates-1';
const packetVersion = 'selection-adjudication-packet-1';
const statuses = new Set([
  'ready',
  'partial_graph',
  'empty',
  'failed_graph',
  'failed_bundles',
]);
const overheadFields = [
  'displayTextBytes',
  'verificationUnits',
  'documentHops',
];

function check(value, message) {
  if (!value) throw new Error(message);
}

function sortedJson(value) {
  if (Array.isArray(value)) return value.map(sortedJson);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortedJson(value[key])]),
  );
}

function digest(value) {
  return createHash('sha256')
    .update(JSON.stringify(sortedJson(value)))
    .digest('hex');
}

export function adapterSourceSha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function buildConfiguration({ builder, budgets, adapterSha256 }) {
  return {
    model: builder.model,
    graph: builder.options ?? {},
    budgets,
    ...(adapterSha256 ? { adapterSha256 } : {}),
  };
}

function caseIdentity(snapshot) {
  const { caseId, familyId, snapshotId, roleId, asOfTurn, sourceSha256 } =
    snapshot;
  return { caseId, familyId, snapshotId, roleId, asOfTurn, sourceSha256 };
}

function matchesIdentity(left, right) {
  return (
    left && right && digest(caseIdentity(left)) === digest(caseIdentity(right))
  );
}

function buildFrozenRow(status, contents, configurationSha256) {
  const signed = { status, configurationSha256, ...contents };
  return { ...signed, candidateSha256: digest(signed) };
}

export async function freezeSelectionCandidates({
  cases,
  familySplits,
  split = 'train',
  builder,
  embed,
  rerank,
  budgets,
  adapterSha256,
  caseLimit,
  workers = 1,
  onCase,
}) {
  check(
    ['train', 'dev', 'test'].includes(split),
    'Invalid frozen candidate split.',
  );
  check(Array.isArray(cases) && cases.length, 'Provide cases to freeze.');
  check(
    caseLimit === undefined ||
      (Number.isSafeInteger(caseLimit) && caseLimit > 0),
    'Invalid frozen candidate limit.',
  );
  check(
    Number.isSafeInteger(workers) && workers >= 1 && workers <= 3,
    'Use one to three candidate freezing workers.',
  );
  const ids = new Set();
  for (const { snapshot } of cases) {
    assertAssistanceFamily(
      snapshot,
      familySplits,
      familySplits?.[snapshot.familyId],
    );
    check(
      !ids.has(snapshot.snapshotId),
      'Snapshot IDs must be unique when freezing candidates.',
    );
    ids.add(snapshot.snapshotId);
  }
  const scoped = cases.filter(
    ({ snapshot }) => familySplits[snapshot.familyId] === split,
  );
  const selected =
    caseLimit === undefined ? scoped : scoped.slice(0, caseLimit);
  check(selected.length, `No cases belong to the ${split} split.`);
  const configuration = buildConfiguration({ builder, budgets, adapterSha256 });
  const configurationSha256 = digest(configuration);
  async function freezeCase({ snapshot, query }) {
    let identity = caseIdentity(snapshot);
    let contents = { identity, query };
    let failureStatus = 'failed_graph';
    let status;
    try {
      identity = caseIdentity(sealDialecticalSnapshot(snapshot).snapshot);
      contents = { identity, query };
      const graph = await buildDialecticalGraph({
        ...builder,
        snapshot,
        embed,
      });
      contents.graph = graph;
      if (graph.build.state !== 'complete') {
        status = 'partial_graph';
      } else {
        failureStatus = 'failed_bundles';
        const candidates = await prepareDialecticalBundles(graph, {
          query,
          embed,
          rerank,
          budgets,
        });
        const { view, bundleIdByAlias, topicIdByAlias, rejected, retrieval } =
          candidates;
        const prep = preparationReplayInput(graph, candidates, budgets);
        contents = {
          ...contents,
          view,
          prep,
          bundleIdByAlias,
          topicIdByAlias,
          rejected,
          retrieval,
        };
        status = view.bundles.some(
          ({ blockedReasons }) => !blockedReasons.length,
        )
          ? 'ready'
          : 'empty';
      }
    } catch {
      status = failureStatus;
    }
    const row = buildFrozenRow(status, contents, configurationSha256);
    onCase?.({ snapshotId: snapshot.snapshotId, status });
    return [snapshot.snapshotId, row];
  }
  const rows = Array.from({ length: selected.length });
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(workers, selected.length) }, async () => {
      while (next < selected.length) {
        const index = next++;
        rows[index] = await freezeCase(selected[index]);
      }
    }),
  );
  const body = {
    schemaVersion: cacheVersion,
    split,
    configuration,
    bySnapshot: Object.fromEntries(rows),
  };
  return { ...body, digest: digest(body) };
}

function verifyCacheDigest(artifact) {
  check(
    artifact?.schemaVersion === cacheVersion &&
      artifact.bySnapshot &&
      typeof artifact.bySnapshot === 'object' &&
      !Array.isArray(artifact.bySnapshot),
    'Invalid frozen candidate artifact.',
  );
  const { digest: expected, ...body } = artifact;
  check(
    expected === digest(body),
    'The frozen candidate artifact content does not match its digest.',
  );
  const configurationSha256 = digest(artifact.configuration);
  for (const [snapshotId, row] of Object.entries(artifact.bySnapshot)) {
    const { candidateSha256, ...contents } = row;
    check(
      statuses.has(row.status) &&
        row.identity?.snapshotId === snapshotId &&
        row.configurationSha256 === configurationSha256 &&
        candidateSha256 === digest(contents),
      'A frozen candidate entry has an invalid identity or digest.',
    );
  }
}

export function validateFrozenCandidates(
  artifact,
  { cases, familySplits, split = 'train', builder, budgets, adapterSha256 },
) {
  verifyCacheDigest(artifact);
  check(
    artifact.split === split,
    `Frozen candidates must belong to the ${split} split.`,
  );
  check(
    digest(artifact.configuration) ===
      digest(buildConfiguration({ builder, budgets, adapterSha256 })),
    'The frozen candidate configuration does not match the current build.',
  );
  const expected = new Map(
    cases.map((item) => [item.snapshot.snapshotId, item]),
  );
  const usable = new Map();
  for (const [snapshotId, row] of Object.entries(artifact.bySnapshot)) {
    const item = expected.get(snapshotId);
    check(
      item &&
        familySplits[item.snapshot.familyId] === split &&
        item.query === row.query &&
        matchesIdentity(
          { ...item.snapshot, sourceSha256: undefined },
          { ...row.identity, sourceSha256: undefined },
        ),
      'A frozen candidate entry does not belong to the declared case and family.',
    );
    if (row.status === 'failed_graph' && !row.identity.sourceSha256) continue;
    const { snapshot } = sealDialecticalSnapshot(item.snapshot);
    check(
      matchesIdentity(snapshot, row.identity),
      'A frozen candidate source digest does not match the current input.',
    );
    if (row.status !== 'ready') continue;
    const { graph, view, prep, bundleIdByAlias } = row;
    check(
      validateDialecticalSnapshot(graph) &&
        matchesIdentity(snapshot, graph.snapshot) &&
        matchesIdentity(snapshot, prep) &&
        graph.build?.state === 'complete' &&
        graph.build.model === builder.model &&
        digest(prep.sources) === digest(graph.documents) &&
        digest(prep.budgets) === digest(budgets),
      'Frozen candidate graph or preparation identity does not match the input.',
    );
    validateSubgraphControlView(view);
    check(
      view.snapshotId === snapshotId &&
        view.familyId === snapshot.familyId &&
        view.asOfTurn === snapshot.asOfTurn &&
        view.budgets.maxCards === budgets.maxCards &&
        view.budgets.maxSources === budgets.maxSources &&
        view.budgets.maxBriefBytes === budgets.maxBriefBytes &&
        view.budgets.maxExpansions === (budgets.maxExpansions ?? 4),
      'The frozen control view scope or budgets do not match the preparation.',
    );
    const bundleIds = new Set(prep.bundles.map(({ id }) => id));
    check(
      bundleIds.size === view.bundles.length &&
        new Set(Object.values(bundleIdByAlias)).size === bundleIds.size &&
        view.bundles.every(({ id }) => bundleIds.has(bundleIdByAlias[id])),
      'Invalid frozen bundle alias mapping.',
    );
    usable.set(snapshotId, row);
  }
  return usable;
}

/** Model-blind placeholders are intentionally insufficient to train until reviewed. */
export function createCandidateAdjudicationPacket(artifact) {
  verifyCacheDigest(artifact);
  const reviewCases = [];
  const referenceRows = [];
  for (const [snapshotId, entry] of Object.entries(artifact.bySnapshot)) {
    const { identity, status, candidateSha256 } = entry;
    if (status !== 'ready') {
      reviewCases.push({ ...identity, status, candidateSha256 });
      continue;
    }
    const admitted = new Set(
      entry.view.bundles
        .filter(({ blockedReasons }) => !blockedReasons.length)
        .map(({ id }) => entry.bundleIdByAlias[id]),
    );
    const bundles = entry.prep.bundles.filter(({ id }) => admitted.has(id));
    const points = [
      ...new Map(
        bundles.flatMap(({ card }) =>
          card.displayedPoints.map((point) => [point.id, point]),
        ),
      ).values(),
    ];
    reviewCases.push({
      ...identity,
      status,
      candidateSha256,
      query: entry.query,
      documents: entry.graph.documents,
      bundles: bundles.map(({ id, card }) => ({
        id,
        pointIds: card.displayedPoints.map((point) => point.id),
      })),
      points,
      topicSummaryDraft: Object.fromEntries(
        Object.values(entry.topicIdByAlias).map((id) => [id, null]),
      ),
    });
    referenceRows.push([
      snapshotId,
      {
        ...identity,
        candidateSha256,
        hotspots: [],
        hotspotMatches: [],
        assessments: points.map(({ id }) => ({
          id,
          grounded: null,
          actionable: null,
        })),
      },
    ]);
  }
  return {
    schemaVersion: packetVersion,
    split: artifact.split,
    frozenCandidatesSha256: artifact.digest,
    guidance: [
      'Use the corresponding real record on the private review side to determine hotspots independently of the displayed candidate points.',
      'For each eligible point, judge grounding against its cited premeeting sources and actionability for the specified role. Match only independently adjudicated hotspots.',
      'The reference draft requires independent boolean judgments and positive, frozen calibration scales before training. Leave blanks unfilled until adjudicated.',
    ],
    cases: reviewCases,
    referenceDraft: {
      schemaVersion: `${artifact.split}-downstream-utility-1`,
      frozenCandidatesSha256: artifact.digest,
      calibration: Object.fromEntries(
        overheadFields.map((field) => [field, null]),
      ),
      bySnapshot: Object.fromEntries(referenceRows),
    },
  };
}
