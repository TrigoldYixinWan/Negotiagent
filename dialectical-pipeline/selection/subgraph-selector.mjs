export const SUBGRAPH_VIEW_VERSION = 'subgraph-control-1';
export const SUBGRAPH_POLICY_VERSION = 'subgraph-value-1';
export const SUBGRAPH_POLICY_FEATURE_NAMES = Object.freeze([
  'selectBias',
  'dHotspotCoverage',
  'dMeanAction',
  'dMeanCertainty',
  'dRepeatedTopics',
  'dDocumentHops',
  'dBriefBytes',
  'expandBias',
  'expandLookaheadGain',
  'expandSourceHotspot',
  'expandProximity',
  'expandNovelty',
  'stopBias',
  'stopHasPicked',
  'stopProgress',
]);
export const SUBGRAPH_POLICY_WEIGHT_COUNT =
  SUBGRAPH_POLICY_FEATURE_NAMES.length;

const plans = new Set(['A', 'B', 'C']);
const defaults = { alpha: 1, beta: 1, gamma: 1 };
const defaultWeights = [
  0, 0.9, 0.6, 0.2, -0.4, -0.25, -0.35, 0, 0.7, 0.1, 0, 0.1, 0, 0.1, 0.2,
];
const trustedViews = new WeakSet();
const guardCodes = new Set([
  'snapshot_mismatch',
  'missing_anchor',
  'invalid_anchor',
  'missing_condition_closure',
  'blocked_bundle',
  'unresolved_binding',
  'missing_sources',
  'missing_card',
]);
const alias = (prefix, index) => `${prefix}${String(index).padStart(6, '0')}`;
const nonempty = (value) => typeof value === 'string' && value.length > 0;
const count = (value) => Number.isSafeInteger(value) && value >= 0;
const unit = (value) => Number.isFinite(value) && value >= 0 && value <= 1;

function requireCondition(condition, description) {
  if (!condition) throw new Error(description);
}

function anchorKey(anchor) {
  const { documentId, start, end, quote } = anchor ?? {};
  if (
    !nonempty(documentId) ||
    !count(start) ||
    !count(end) ||
    end <= start ||
    !nonempty(quote)
  )
    return null;
  return JSON.stringify([documentId, start, end, quote]);
}

function aliasSet(values, aliases, prefix) {
  requireCondition(
    Array.isArray(values) && values.every(nonempty),
    `Missing or invalid ${prefix} references in a candidate bundle.`,
  );
  return [...new Set(values)].map((value) => {
    if (!aliases.has(value)) aliases.set(value, alias(prefix, aliases.size));
    return aliases.get(value);
  });
}

function directionalDistances(rows, seeds, direction) {
  const distance = new Map(seeds.map((id) => [id, 0]));
  const queue = [...seeds];
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i];
    for (const edge of rows.get(current).neighbors) {
      if (
        (edge.direction === direction || edge.direction === 'both') &&
        !rows.get(edge.id).blockedReasons.length &&
        !distance.has(edge.id)
      ) {
        distance.set(edge.id, distance.get(current) + 1);
        queue.push(edge.id);
      }
    }
  }
  return distance;
}

/** Trusted snapshot-to-policy boundary. The controller sees neither quote nor card text. */
export function createSubgraphControlView(input, verifyAnchor) {
  const { snapshotId, familyId, asOfTurn, bundles, seedIds } = input ?? {};
  requireCondition(
    nonempty(snapshotId) &&
      nonempty(familyId) &&
      count(asOfTurn) &&
      Array.isArray(bundles) &&
      typeof verifyAnchor === 'function',
    'A versioned snapshot and source anchor verifier are required.',
  );
  const {
    maxCards,
    maxSources,
    maxBriefBytes,
    maxExpansions = 4,
  } = input.budgets ?? {};
  requireCondition(
    [maxCards, maxSources, maxBriefBytes, maxExpansions].every(count) &&
      maxBriefBytes >= 2,
    'Invalid subgraph budgets.',
  );
  const aliases = new Map();
  for (const bundle of bundles) {
    requireCondition(
      nonempty(bundle?.id) && !aliases.has(bundle.id),
      'Bundle IDs must be unique.',
    );
    aliases.set(bundle.id, alias('B', aliases.size));
  }
  const sources = new Map(),
    documents = new Map(),
    topics = new Map(),
    topicIdByAlias = {};
  const rows = bundles.map((bundle) => {
    const { anchors, requiredAnchors, sourceIds, card } = bundle;
    const context = {
      snapshotId,
      familyId,
      asOfTurn,
      bundleId: bundle.id,
      sourceIds,
    };
    const valid = new Set();
    const verifiedDocuments = new Set();
    const guard = [];
    if (bundle.snapshotId !== undefined && bundle.snapshotId !== snapshotId)
      guard.push('snapshot_mismatch');
    if (bundle.familyId !== undefined && bundle.familyId !== familyId)
      guard.push('snapshot_mismatch');
    if (bundle.asOfTurn !== undefined && bundle.asOfTurn !== asOfTurn)
      guard.push('snapshot_mismatch');
    if (!Array.isArray(anchors) || anchors.length === 0)
      guard.push('missing_anchor');
    for (const anchor of Array.isArray(anchors) ? anchors : []) {
      const key = anchorKey(anchor);
      if (key === null || verifyAnchor(anchor, context) !== true) {
        guard.push('invalid_anchor');
      } else {
        valid.add(key);
        verifiedDocuments.add(anchor.documentId);
      }
    }
    if (
      !Array.isArray(requiredAnchors) ||
      !requiredAnchors.every((anchor) => valid.has(anchorKey(anchor))) ||
      bundle.conditionClosureComplete === false
    )
      guard.push('missing_condition_closure');
    if (bundle.status === 'blocked') guard.push('blocked_bundle');
    if (
      ['ambiguous', 'unresolved'].includes(bundle.status) &&
      bundle.mode !== 'verify'
    )
      guard.push('unresolved_binding');
    const sourceAliases = aliasSet(sourceIds ?? [], sources, 'S');
    if (!sourceAliases.length) guard.push('missing_sources');
    const text = card?.text;
    if (!nonempty(text) || !text.trim()) guard.push('missing_card');
    const documentPath = (Array.isArray(anchors) ? anchors : [])
      .filter((anchor) => valid.has(anchorKey(anchor)))
      .map((anchor) => anchor.documentId);
    const documentIds = aliasSet([...verifiedDocuments], documents, 'D');
    const pathHops = documentPath.filter(
      (doc, index) => index > 0 && doc !== documentPath[index - 1],
    ).length;
    const {
      hotspot = 0,
      action = 0,
      uncertainty = 0,
      documentHops = pathHops,
      forwardDistance = null,
      backwardDistance = null,
    } = bundle;
    requireCondition(
      [hotspot, action, uncertainty].every(unit) &&
        count(documentHops) &&
        [forwardDistance, backwardDistance].every(
          (value) => value === null || count(value),
        ),
      'Bundle features must be valid bounded scores and nonnegative counts.',
    );
    const neighbors = (bundle.neighbors ?? []).map((neighbor) => {
      const { id, direction = 'both' } =
        typeof neighbor === 'string' ? { id: neighbor } : neighbor;
      requireCondition(
        aliases.has(id) && ['forward', 'backward', 'both'].includes(direction),
        'Invalid bundle neighbor.',
      );
      return { id: aliases.get(id), direction };
    });
    const bundleAlias = aliases.get(bundle.id);
    const topicAliases = aliasSet(bundle.topicIds ?? [], topics, 'T');
    const fallbackTopic = alias('U', Number(bundleAlias.slice(1)));
    if (!topicAliases.length)
      topicIdByAlias[fallbackTopic] = `bundle:${bundle.id}`;
    return Object.freeze({
      id: bundleAlias,
      sourceIds: Object.freeze(sourceAliases),
      documentIds: Object.freeze(documentIds),
      startDocument: documents.get(documentPath[0]) ?? null,
      endDocument: documents.get(documentPath.at(-1)) ?? null,
      topicIds: Object.freeze(
        topicAliases.length ? topicAliases : [fallbackTopic],
      ),
      neighbors: Object.freeze(
        neighbors.filter((edge) => edge.id !== bundleAlias).map(Object.freeze),
      ),
      hotspot,
      action,
      uncertainty,
      documentHops,
      forwardDistance,
      backwardDistance,
      textBytes: nonempty(text) ? Buffer.byteLength(JSON.stringify(text)) : 0,
      blockedReasons: Object.freeze([...new Set(guard)].sort()),
    });
  });
  const rowById = new Map(rows.map((row) => [row.id, row]));
  const requested =
    seedIds == null
      ? [rows.find((row) => !row.blockedReasons.length)?.id].filter(Boolean)
      : [...new Set(seedIds)].map((id) => {
          requireCondition(aliases.has(id), `Unknown selection seed ${id}.`);
          return aliases.get(id);
        });
  const seeds = requested.filter(
    (id) => !rowById.get(id).blockedReasons.length,
  );
  const forward = directionalDistances(rowById, seeds, 'forward');
  const backward = directionalDistances(rowById, seeds, 'backward');
  const bundlesWithDistances = rows.map((row) =>
    Object.freeze({
      ...row,
      forwardDistance: row.forwardDistance ?? forward.get(row.id) ?? null,
      backwardDistance: row.backwardDistance ?? backward.get(row.id) ?? null,
    }),
  );
  const view = Object.freeze({
    schemaVersion: SUBGRAPH_VIEW_VERSION,
    snapshotId,
    familyId,
    asOfTurn,
    budgets: Object.freeze({
      maxCards,
      maxSources,
      maxBriefBytes,
      maxExpansions,
    }),
    bundles: Object.freeze(bundlesWithDistances),
    seedIds: Object.freeze(seeds),
  });
  trustedViews.add(view);
  return {
    view,
    bundleIdByAlias: Object.freeze(
      Object.fromEntries([...aliases].map(([id, ref]) => [ref, id])),
    ),
    topicIdByAlias: Object.freeze({
      ...topicIdByAlias,
      ...Object.fromEntries([...topics].map(([id, ref]) => [ref, id])),
    }),
  };
}

function hasKeys(value, keys) {
  return (
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function validAliases(values, pattern) {
  return (
    Array.isArray(values) &&
    new Set(values).size === values.length &&
    values.every((value) => typeof value === 'string' && pattern.test(value))
  );
}

/** Validate serialized anonymous views before a controller or external skill can consume them. */
export function validateSubgraphControlView(view) {
  if (trustedViews.has(view)) return view;
  requireCondition(
    hasKeys(view, [
      'schemaVersion',
      'snapshotId',
      'familyId',
      'asOfTurn',
      'budgets',
      'bundles',
      'seedIds',
    ]) &&
      view.schemaVersion === SUBGRAPH_VIEW_VERSION &&
      nonempty(view.snapshotId) &&
      nonempty(view.familyId) &&
      count(view.asOfTurn) &&
      Array.isArray(view.bundles) &&
      validAliases(view.seedIds, /^B\d{6,}$/) &&
      hasKeys(view.budgets, [
        'maxCards',
        'maxSources',
        'maxBriefBytes',
        'maxExpansions',
      ]) &&
      Object.values(view.budgets).every(count) &&
      view.budgets.maxBriefBytes >= 2,
    'Invalid anonymous subgraph control view.',
  );
  const ids = view.bundles.map((row) => row?.id);
  requireCondition(
    validAliases(ids, /^B\d{6,}$/),
    'Invalid or duplicate anonymous bundle IDs.',
  );
  const indexed = new Set(ids);
  requireCondition(
    view.seedIds.every((ref) => indexed.has(ref)),
    'Selection seeds must reference known bundles.',
  );
  for (const row of view.bundles) {
    requireCondition(
      hasKeys(row, [
        'id',
        'sourceIds',
        'documentIds',
        'startDocument',
        'endDocument',
        'topicIds',
        'neighbors',
        'hotspot',
        'action',
        'uncertainty',
        'documentHops',
        'forwardDistance',
        'backwardDistance',
        'textBytes',
        'blockedReasons',
      ]) &&
        validAliases(row.sourceIds, /^S\d{6,}$/) &&
        validAliases(row.documentIds, /^D\d{6,}$/) &&
        validAliases(row.topicIds, /^[TU]\d{6,}$/) &&
        row.topicIds.length > 0 &&
        [row.startDocument, row.endDocument].every(
          (id) => id === null || row.documentIds.includes(id),
        ) &&
        [row.hotspot, row.action, row.uncertainty].every(unit) &&
        count(row.documentHops) &&
        count(row.textBytes) &&
        [row.forwardDistance, row.backwardDistance].every(
          (value) => value === null || count(value),
        ) &&
        Array.isArray(row.blockedReasons) &&
        row.blockedReasons.every((code) => guardCodes.has(code)) &&
        Array.isArray(row.neighbors) &&
        row.neighbors.every(
          (edge) =>
            hasKeys(edge, ['id', 'direction']) &&
            indexed.has(edge.id) &&
            edge.id !== row.id &&
            ['forward', 'backward', 'both'].includes(edge.direction),
        ),
      'Invalid anonymous bundle row.',
    );
  }
  return view;
}

function utility(rows, budgets, coefficients) {
  const hotspotByTopic = new Map(),
    actionByTopic = new Map();
  const sources = new Set(),
    documents = new Set();
  let textBytes = 2,
    repeatedTopics = 0,
    uncertainty = 0,
    documentHops = 0,
    previousDocument = null;
  for (const row of rows) {
    row.sourceIds.forEach((id) => sources.add(id));
    row.documentIds.forEach((id) => documents.add(id));
    textBytes += row.textBytes + (textBytes > 2 ? 1 : 0);
    if (row.topicIds.every((id) => hotspotByTopic.has(id))) repeatedTopics++;
    for (const topic of row.topicIds) {
      hotspotByTopic.set(
        topic,
        Math.max(
          hotspotByTopic.get(topic) ?? 0,
          row.hotspot / row.topicIds.length,
        ),
      );
      actionByTopic.set(
        topic,
        Math.max(
          actionByTopic.get(topic) ?? 0,
          row.action / row.topicIds.length,
        ),
      );
    }
    uncertainty += row.uncertainty;
    documentHops +=
      row.documentHops +
      Number(
        previousDocument !== null && row.startDocument !== previousDocument,
      );
    previousDocument = row.endDocument;
  }
  const cards = Math.max(1, budgets.maxCards);
  const hotspotSalience =
    [...hotspotByTopic.values()].reduce((sum, value) => sum + value, 0) / cards;
  const actionClosure =
    [...actionByTopic.values()].reduce((sum, value) => sum + value, 0) / cards;
  const bytes = (textBytes - 2) / Math.max(1, budgets.maxBriefBytes - 2);
  const cognitiveOverhead =
    (repeatedTopics / cards +
      uncertainty / cards +
      Math.min(1, documentHops / Math.max(1, budgets.maxSources)) +
      bytes) /
    4;
  const scalar =
    coefficients.alpha * hotspotSalience +
    coefficients.beta * actionClosure -
    coefficients.gamma * cognitiveOverhead;
  return {
    hotspotSalience,
    actionClosure,
    cognitiveOverhead,
    scalar,
    costs: {
      cards: rows.length,
      sources: sources.size,
      documents: documents.size,
      textBytes,
    },
    overhead: { repeatedTopics, uncertainty, documentHops },
  };
}

function feasible(result, budgets) {
  return (
    result.costs.cards <= budgets.maxCards &&
    result.costs.sources <= budgets.maxSources &&
    result.costs.textBytes <= budgets.maxBriefBytes
  );
}

function environment(view, options) {
  validateSubgraphControlView(view);
  const coefficients = { ...defaults, ...options.coefficients };
  requireCondition(
    Object.values(coefficients).every(
      (value) => Number.isFinite(value) && value >= 0,
    ),
    'Utility coefficients must be finite and nonnegative.',
  );
  const rows = new Map(view.bundles.map((row) => [row.id, row]));
  const admitted = (id) => {
    const row = rows.get(id);
    return (
      row &&
      !row.blockedReasons.length &&
      row.sourceIds.length &&
      row.documentIds.length &&
      row.textBytes >= 2
    );
  };
  return { coefficients, rows, admitted, budgets: view.budgets };
}

function availableNeighbors(row, discovered, admitted) {
  const unseen = new Set();
  return row.neighbors.filter(({ id }) => {
    if (!admitted(id) || discovered.has(id) || unseen.has(id)) return false;
    unseen.add(id);
    return true;
  });
}

function marginal(next, base) {
  return [
    next.hotspotSalience - base.hotspotSalience,
    next.actionClosure - base.actionClosure,
    next.cognitiveOverhead - base.cognitiveOverhead,
  ];
}

function compareIds(a, b) {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function applyExploration({ rows, admitted, budgets }, discovered, trace) {
  const explored = new Set();
  while (explored.size < budgets.maxExpansions) {
    const row = [...discovered]
      .map((id) => rows.get(id))
      .find(
        (candidate) =>
          !explored.has(candidate.id) &&
          availableNeighbors(candidate, discovered, admitted).length > 0,
      );
    if (!row) break;
    const revealed = availableNeighbors(row, discovered, admitted).map(
      ({ id }) => id,
    );
    revealed.forEach((id) => discovered.add(id));
    explored.add(row.id);
    trace.push({ action: 'EXPAND', bundleId: row.id, revealed });
  }
}

function expandedCandidates(env, seedIds) {
  const discovered = new Set(seedIds.filter(env.admitted));
  const trace = [];
  applyExploration(env, discovered, trace);
  return { discovered, trace };
}

/** The same anonymous, budget-limited rows exposed in training and deployment. */
export function projectSelectionCandidates(view) {
  const env = environment(view, {});
  const { discovered } = expandedCandidates(env, view.seedIds);
  return {
    budgets: { ...env.budgets },
    bundles: [...discovered]
      .sort((a, b) => a.localeCompare(b))
      .map((id) => {
        const row = env.rows.get(id);
        return {
          id,
          topicIds: [...row.topicIds],
          sourceIds: [...row.sourceIds],
          neighbors: row.neighbors
            .filter(({ id }) => discovered.has(id))
            .map(({ id, direction }) => ({ id, direction })),
          hotspot: row.hotspot,
          action: row.action,
          uncertainty: row.uncertainty,
          forwardDistance: row.forwardDistance,
          backwardDistance: row.backwardDistance,
          documentHops: row.documentHops,
          textBytes: row.textBytes,
        };
      }),
  };
}

function scriptedPolicy(view, options) {
  const { skillActions } = options;
  const env = environment(view, options);
  const { discovered, trace } = expandedCandidates(env, view.seedIds);
  requireCondition(
    Array.isArray(skillActions) &&
      skillActions.length >= 1 &&
      skillActions.length <= env.budgets.maxCards + 1 &&
      hasKeys(skillActions.at(-1), ['action']) &&
      skillActions.at(-1).action === 'STOP',
    'The selection skill must conclude with exactly one explicit STOP.',
  );
  const selected = new Set();
  const picked = [];
  let score = utility(picked, env.budgets, env.coefficients);
  for (const step of skillActions.slice(0, -1)) {
    requireCondition(
      hasKeys(step, ['action', 'bundleId']) &&
        step.action === 'SELECT' &&
        discovered.has(step.bundleId) &&
        !selected.has(step.bundleId),
      'The selection skill proposed an unavailable, repeated, or invalid action.',
    );
    const row = env.rows.get(step.bundleId);
    const next = utility([...picked, row], env.budgets, env.coefficients);
    requireCondition(
      feasible(next, env.budgets),
      'The selection skill exceeded a hard budget.',
    );
    picked.push(row);
    selected.add(row.id);
    score = next;
    trace.push({ action: 'SELECT', bundleId: row.id, costs: score.costs });
  }
  trace.push({ action: 'STOP', reason: 'selection_skill_stop' });
  return {
    bundleIds: [...selected],
    trace,
    stopReason: 'selection_skill_stop',
    utility: score,
  };
}

function connectionTreePaths(adjacency, roots) {
  const queue = [...roots].sort((a, b) => a.localeCompare(b));
  const parent = new Map(queue.map((id) => [id, null]));
  for (let i = 0; i < queue.length; i++) {
    for (const neighbor of adjacency.get(queue[i])) {
      if (parent.has(neighbor)) continue;
      parent.set(neighbor, queue[i]);
      queue.push(neighbor);
    }
  }
  return parent;
}

function pathToTree(parent, id) {
  const path = [id];
  for (
    let previous = parent.get(id);
    previous !== null;
    previous = parent.get(previous)
  )
    path.push(previous);
  return path.reverse();
}

function connectedCoveragePolicy(view, options) {
  const env = environment(view, options);
  const { discovered, trace } = expandedCandidates(env, view.seedIds);
  const { budgets, coefficients, rows } = env;
  const {
    edgeCost = 0.01,
    bridgeCost = 0.04,
    maxEdges = Math.max(0, budgets.maxCards + budgets.maxExpansions - 1),
    maxBridgeNodes = budgets.maxExpansions,
  } = options.connectivity ?? {};
  requireCondition(
    [edgeCost, bridgeCost].every(
      (cost) => Number.isFinite(cost) && cost >= 0,
    ) &&
      count(maxEdges) &&
      count(maxBridgeNodes),
    'Invalid Plan B connectivity costs or budgets.',
  );
  const adjacencySets = new Map([...discovered].map((id) => [id, new Set()]));
  for (const id of discovered) {
    for (const neighbor of rows.get(id).neighbors) {
      if (!discovered.has(neighbor.id)) continue;
      adjacencySets.get(id).add(neighbor.id);
      adjacencySets.get(neighbor.id).add(id);
    }
  }
  const adjacency = new Map(
    [...adjacencySets].map(([id, neighbors]) => [
      id,
      [...neighbors].sort((a, b) => a.localeCompare(b)),
    ]),
  );
  const price = (vertices, terminals) => {
    const edges = Math.max(0, vertices - 1);
    const bridges = vertices - terminals;
    return { edges, bridges, cost: edges * edgeCost + bridges * bridgeCost };
  };
  const rank = (a, b) =>
    b.gain - a.gain ||
    a.next.costs.sources - b.next.costs.sources ||
    a.next.costs.textBytes - b.next.costs.textBytes ||
    compareIds(a, b);
  const empty = utility([], budgets, coefficients);
  const unseen = new Set(adjacency.keys());
  const candidateRoots = new Set();
  let hasFeasibleRoot = false;
  for (const id of adjacency.keys()) {
    if (!unseen.has(id)) continue;
    const component = [...connectionTreePaths(adjacency, [id]).keys()];
    component.forEach((member) => unseen.delete(member));
    const roots = component
      .map((root) => {
        const next = utility([rows.get(root)], budgets, coefficients);
        return { id: root, next, gain: next.scalar - empty.scalar };
      })
      .filter(({ next }) => feasible(next, budgets))
      .sort(rank);
    hasFeasibleRoot ||= roots.length > 0;
    for (const root of roots) {
      if (
        root.gain > 1e-12 &&
        (root === roots[0] || view.seedIds.includes(root.id))
      )
        candidateRoots.add(root.id);
    }
  }

  const grow = (rootId) => {
    const picked = [rows.get(rootId)];
    const terminals = new Set([rootId]);
    const vertices = new Set(terminals);
    const edges = [];
    let score = utility(picked, budgets, coefficients);
    let connection = price(vertices.size, terminals.size);
    let reason = 'no_feasible_bundle';
    const steps = [
      {
        action: 'SELECT',
        bundleId: rootId,
        costs: score.costs,
        bridgePath: [rootId],
      },
    ];
    while (picked.length < budgets.maxCards) {
      const parents = connectionTreePaths(adjacency, vertices);
      const choices = [];
      for (const id of parents.keys()) {
        if (terminals.has(id)) continue;
        const path = pathToTree(parents, id);
        const nextPrice = price(
          vertices.size + path.length - 1,
          terminals.size + 1,
        );
        if (nextPrice.edges > maxEdges || nextPrice.bridges > maxBridgeNodes)
          continue;
        const next = utility([...picked, rows.get(id)], budgets, coefficients);
        if (!feasible(next, budgets)) continue;
        const gain =
          next.scalar - nextPrice.cost - (score.scalar - connection.cost);
        choices.push({ id, next, gain, path, nextPrice });
      }
      const best = choices.filter(({ gain }) => gain > 1e-12).sort(rank)[0];
      if (!best) {
        reason = choices.length
          ? 'nonpositive_marginal_utility'
          : 'no_feasible_bundle';
        break;
      }
      for (let i = 1; i < best.path.length; i++) {
        vertices.add(best.path[i]);
        edges.push([best.path[i - 1], best.path[i]]);
      }
      terminals.add(best.id);
      picked.push(rows.get(best.id));
      score = best.next;
      connection = best.nextPrice;
      steps.push({
        action: 'SELECT',
        bundleId: best.id,
        costs: score.costs,
        bridgePath: best.path,
      });
    }
    return {
      rootId,
      bundleIds: [...terminals],
      steps,
      reason,
      score,
      edges,
      bridgeBundleIds: [...vertices].filter((id) => !terminals.has(id)),
      cost: connection.cost,
      net: score.scalar - connection.cost,
    };
  };
  const optimal = [...candidateRoots]
    .map(grow)
    .sort(
      (a, b) =>
        b.net - a.net ||
        a.score.costs.sources - b.score.costs.sources ||
        a.score.costs.textBytes - b.score.costs.textBytes ||
        a.rootId.localeCompare(b.rootId),
    )[0];
  const stopReason =
    optimal?.reason ??
    (hasFeasibleRoot ? 'nonpositive_marginal_utility' : 'no_feasible_bundle');
  const score = optimal?.score ?? empty;
  return {
    bundleIds: optimal?.bundleIds ?? [],
    trace: [
      ...trace,
      ...(optimal?.steps ?? []),
      { action: 'STOP', reason: stopReason },
    ],
    stopReason,
    utility: {
      ...score,
      scalar: optimal?.net ?? score.scalar,
      structuralScalar: score.scalar,
      connectivity: {
        rootId: optimal?.rootId ?? null,
        edges: optimal?.edges ?? [],
        bridgeBundleIds: optimal?.bridgeBundleIds ?? [],
        cost: optimal?.cost ?? 0,
      },
    },
  };
}

function actionProbabilities(logits, maxLogit) {
  const mass = logits.map((logit) => Math.exp(logit - maxLogit));
  const total = mass.reduce((sum, value) => sum + value, 0);
  return mass.map((value) => value / total);
}

function briefValueState(picked, budgets) {
  const hotByTopic = new Map();
  const sources = new Set();
  let textBytes = 2;
  let repeatedTopics = 0;
  let sumAction = 0;
  let sumCertainty = 0;
  let documentHops = 0;
  let previousDocument = null;
  for (const row of picked) {
    row.sourceIds.forEach((id) => sources.add(id));
    textBytes += row.textBytes + (textBytes > 2 ? 1 : 0);
    if (row.topicIds.every((topicId) => hotByTopic.has(topicId)))
      repeatedTopics += 1;
    for (const topicId of row.topicIds) {
      hotByTopic.set(
        topicId,
        Math.max(
          hotByTopic.get(topicId) ?? 0,
          row.hotspot / row.topicIds.length,
        ),
      );
    }
    sumAction += row.action;
    sumCertainty += 1 - row.uncertainty;
    for (const documentId of row.documentIds) {
      if (previousDocument !== null && previousDocument !== documentId)
        documentHops += 1;
      previousDocument = documentId;
    }
  }
  const n = picked.length;
  const cardsScale = Math.max(1, budgets.maxCards);
  return {
    cards: n,
    hotCov: [...hotByTopic.values()].reduce((sum, value) => sum + value, 0),
    avgAct: n ? sumAction / n : 0,
    avgCert: n ? sumCertainty / n : 0,
    repNorm: repeatedTopics / cardsScale,
    hopsNorm: Math.min(1, documentHops / Math.max(1, budgets.maxSources)),
    bytesNorm: (textBytes - 2) / Math.max(1, budgets.maxBriefBytes - 2),
    feasible:
      n <= budgets.maxCards &&
      sources.size <= budgets.maxSources &&
      textBytes <= budgets.maxBriefBytes,
  };
}

function eligibleLinearActions(
  env,
  { discovered, explored, picked, selected },
  coefficients,
) {
  const { rows, budgets, admitted } = env;
  const cardsScale = Math.max(1, budgets.maxCards);
  const baseVal = briefValueState(picked, budgets);
  const remaining = Math.max(0, (budgets.maxCards - picked.length) / cardsScale);
  const hasPicked = picked.length > 0 ? 1 : 0;
  const stopProgress = picked.length > 0 ? picked.length / cardsScale : 0;
  const eligible = [
    {
      action: 'STOP',
      features: [
        0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, hasPicked, stopProgress,
      ],
    },
  ];
  const additions = new Map();
  const feasibleAddition = (id) => {
    if (!additions.has(id)) {
      const candidate = [...picked, rows.get(id)];
      const nextUtil = utility(candidate, budgets, coefficients);
      additions.set(
        id,
        feasible(nextUtil, budgets)
          ? { nextUtil, nextVal: briefValueState(candidate, budgets) }
          : null,
      );
    }
    return additions.get(id);
  };
  const selectDeltas = (nextVal) => [
    nextVal.hotCov - baseVal.hotCov,
    nextVal.avgAct - baseVal.avgAct,
    nextVal.avgCert - baseVal.avgCert,
    nextVal.repNorm - baseVal.repNorm,
    nextVal.hopsNorm - baseVal.hopsNorm,
    nextVal.bytesNorm - baseVal.bytesNorm,
  ];
  for (const row of Array.from(discovered, (id) => rows.get(id)).sort(
    compareIds,
  )) {
    const { id } = row;
    const forward =
      row.forwardDistance === null ? 0 : 1 / (1 + row.forwardDistance);
    const backward =
      row.backwardDistance === null ? 0 : 1 / (1 + row.backwardDistance);
    const proximity = 0.5 * (forward + backward);
    if (!selected.has(id)) {
      const added = feasibleAddition(id);
      if (added) {
        eligible.push({
          action: 'SELECT',
          id,
          next: added.nextUtil,
          nextVal: added.nextVal,
          features: [
            1,
            ...selectDeltas(added.nextVal),
            0,
            0,
            0,
            0,
            0,
            0,
            0,
            0,
          ],
        });
      }
    }
    if (
      remaining > 0 &&
      explored.size < budgets.maxExpansions &&
      !explored.has(id)
    ) {
      const neighbors = availableNeighbors(row, discovered, admitted);
      if (neighbors.length) {
        // EXPAND reveals direct neighbors only; lookahead peeks 1-2 hops within remaining budget.
        const distances = new Map(neighbors.map(({ id }) => [id, 1]));
        if (budgets.maxExpansions - explored.size >= 2) {
          for (const { id: neighbor } of neighbors) {
            for (const { id: peer } of availableNeighbors(
              rows.get(neighbor),
              discovered,
              admitted,
            )) {
              if (!distances.has(peer)) distances.set(peer, 2);
            }
          }
        }
        let bestLh = 0;
        for (const [peer, hops] of distances) {
          const added = feasibleAddition(peer);
          if (!added) continue;
          const [dHot, dAct, dCert, dRep, dHops, dBytes] = selectDeltas(
            added.nextVal,
          );
          const lookaheadGain =
            (coefficients.alpha * dHot +
              0.6 * coefficients.beta * dAct +
              0.2 * coefficients.beta * dCert -
              coefficients.gamma *
                (0.4 * dRep + 0.25 * dHops + 0.35 * dBytes)) /
            hops;
          if (lookaheadGain > bestLh) bestLh = lookaheadGain;
        }
        eligible.push({
          action: 'EXPAND',
          id,
          neighbors,
          features: [
            0,
            0,
            0,
            0,
            0,
            0,
            0,
            1,
            bestLh,
            row.hotspot,
            proximity,
            Math.min(1, neighbors.length / 5),
            0,
            0,
            0,
          ],
        });
      }
    }
  }
  return eligible;
}

function linearPolicy(view, options, learn, { decisions, actions } = {}) {
  const env = environment(view, options);
  const { rows, budgets, coefficients, admitted } = env;
  const weights = options.weights ?? weightsFor(coefficients);
  const emptyStopBias = options.emptyStopBias ?? 0;
  requireCondition(
    weights.length === defaultWeights.length &&
      [...weights].every(Number.isFinite),
    'Invalid linear weight vector.',
  );
  requireCondition(Number.isFinite(emptyStopBias), 'Invalid empty STOP bias.');
  const discovered = new Set(view.seedIds.filter(admitted));
  const explored = new Set(),
    selected = new Set();
  const picked = [],
    trace = [];
  const gradient = Array(weights.length).fill(0);
  let score = utility(picked, budgets, coefficients);
  for (;;) {
    const eligible = eligibleLinearActions(
      env,
      { discovered, explored, picked, selected },
      coefficients,
    );
    const logits = eligible.map(({ features }) =>
      features.reduce((sum, value, index) => sum + weights[index] * value, 0),
    );
    if (!picked.length) logits[0] += emptyStopBias;
    const max = Math.max(...logits);
    let chosen = logits.indexOf(max);
    const probs = learn || decisions ? actionProbabilities(logits, max) : null;
    if (actions) {
      const expected = actions[trace.length];
      chosen = eligible.findIndex(
        ({ action, id }) =>
          expected?.action === action && expected.bundleId === id,
      );
      requireCondition(chosen !== -1, 'A replay action is missing or illegal.');
    } else if (learn) {
      let draw = learn();
      for (let i = 0; i < probs.length; i++) {
        draw -= probs[i];
        if (draw < 0 || i === probs.length - 1) {
          chosen = i;
          break;
        }
      }
      gradient.forEach((_, index) => {
        gradient[index] +=
          eligible[chosen].features[index] -
          eligible.reduce(
            (sum, option, i) => sum + probs[i] * option.features[index],
            0,
          );
      });
    }
    const step = eligible[chosen];
    if (decisions) {
      decisions.push({
        chosenIndex: chosen,
        actions: eligible.map(({ action, id }, index) => ({
          action,
          ...(id !== undefined ? { bundleId: id } : {}),
          logit: logits[index],
          probability: probs[index],
        })),
      });
    }
    if (step.action === 'STOP') {
      requireCondition(
        !actions || actions.length === trace.length + 1,
        'A replay must end at its only STOP.',
      );
      const reason = eligible.length > 1 ? 'policy_stop' : 'no_feasible_action';
      trace.push({ action: 'STOP', reason });
      return {
        bundleIds: [...selected],
        trace,
        stopReason: reason,
        utility: score,
        gradient,
      };
    }
    if (step.action === 'EXPAND') {
      explored.add(step.id);
      const revealed = step.neighbors.map(({ id }) => id);
      revealed.forEach((id) => discovered.add(id));
      trace.push({ action: 'EXPAND', bundleId: step.id, revealed });
    } else {
      selected.add(step.id);
      picked.push(rows.get(step.id));
      score = step.next;
      trace.push({ action: 'SELECT', bundleId: step.id, costs: score.costs });
    }
  }
}

function beamLinearPolicy(view, options) {
  const env = environment(view, options);
  const { rows, budgets, coefficients, admitted } = env;
  const weights = options.weights ?? weightsFor(coefficients);
  const emptyStopBias = options.emptyStopBias ?? 0;
  const beamWidth = options.beamWidth ?? 4;
  requireCondition(
    weights.length === defaultWeights.length &&
      [...weights].every(Number.isFinite),
    'Invalid linear weight vector.',
  );
  requireCondition(Number.isFinite(emptyStopBias), 'Invalid empty STOP bias.');
  requireCondition(
    count(beamWidth) && beamWidth >= 1 && beamWidth <= 16,
    'Beam width must be an integer between 1 and 16.',
  );
  let active = [
    {
      discovered: new Set(view.seedIds.filter(admitted)),
      explored: new Set(),
      selected: new Set(),
      picked: [],
      trace: [],
      score: utility([], budgets, coefficients),
      termVal: 0,
      expSteps: 0,
    },
  ];
  const finished = [];
  const maxSteps = budgets.maxCards + budgets.maxExpansions + 1;
  for (let depth = 0; depth < maxSteps && active.length; depth++) {
    const nextStates = new Map();
    for (const node of active) {
      const eligible = eligibleLinearActions(env, node, coefficients);
      const logits = eligible.map(({ features }) =>
        features.reduce((sum, value, index) => sum + weights[index] * value, 0),
      );
      if (!node.picked.length) logits[0] += emptyStopBias;
      const stopScore = logits[0];
      const reason = eligible.length > 1 ? 'policy_stop' : 'no_feasible_action';
      finished.push({
        bundleIds: [...node.selected],
        trace: [...node.trace, { action: 'STOP', reason }],
        stopReason: reason,
        utility: node.score,
        value: node.termVal - 0.005 * node.expSteps,
        expSteps: node.expSteps,
        cards: node.picked.length,
      });
      const ranked = eligible
        .slice(1)
        .map((step, offset) => ({ step, adv: logits[offset + 1] - stopScore }))
        .sort((left, right) => right.adv - left.adv);
      for (const { step, adv } of ranked.slice(0, beamWidth)) {
        if (adv <= -0.05) continue;
        let nextNode;
        if (step.action === 'EXPAND') {
          const discovered = new Set(node.discovered);
          step.neighbors.forEach(({ id }) => discovered.add(id));
          const explored = new Set(node.explored);
          explored.add(step.id);
          nextNode = {
            discovered,
            explored,
            selected: new Set(node.selected),
            picked: [...node.picked],
            trace: [
              ...node.trace,
              {
                action: 'EXPAND',
                bundleId: step.id,
                revealed: step.neighbors.map(({ id }) => id),
              },
            ],
            score: node.score,
            termVal: node.termVal,
            expSteps: node.expSteps + 1,
          };
        } else {
          const selected = new Set(node.selected);
          selected.add(step.id);
          nextNode = {
            discovered: new Set(node.discovered),
            explored: new Set(node.explored),
            selected,
            picked: [...node.picked, rows.get(step.id)],
            trace: [
              ...node.trace,
              { action: 'SELECT', bundleId: step.id, costs: step.next.costs },
            ],
            score: step.next,
            termVal: node.termVal + adv,
            expSteps: node.expSteps,
          };
        }
        const priority =
          nextNode.termVal +
          (step.action === 'EXPAND' ? Math.max(0, adv) : 0) -
          0.005 * nextNode.expSteps;
        const key = `${[...nextNode.selected].join(',')}|${[...nextNode.explored].sort().join(',')}`;
        const prev = nextStates.get(key);
        if (!prev || priority > prev.priority) {
          nextStates.set(key, { ...nextNode, priority });
        }
      }
    }
    active = [...nextStates.values()]
      .sort((left, right) => right.priority - left.priority)
      .slice(0, beamWidth);
  }
  finished.sort(
    (left, right) =>
      right.value - left.value ||
      left.expSteps - right.expSteps ||
      left.cards - right.cards ||
      left.bundleIds.join(',').localeCompare(right.bundleIds.join(',')),
  );
  const best = finished[0];
  return {
    bundleIds: best.bundleIds,
    trace: best.trace,
    stopReason: best.stopReason,
    utility: best.utility,
  };
}

/** Replay or sample the same legal policy transitions used for fitting. */
export function inspectLinearPolicy(
  view,
  { weights, coefficients, emptyStopBias, actions, random } = {},
) {
  requireCondition(
    !actions || (Array.isArray(actions) && !random),
    'Use replay actions or sampling, not both.',
  );
  const decisions = [];
  const { gradient: _gradient, ...result } = linearPolicy(
    view,
    { weights, coefficients, emptyStopBias },
    random,
    { actions, decisions },
  );
  return {
    snapshotId: view.snapshotId,
    familyId: view.familyId,
    asOfTurn: view.asOfTurn,
    ...result,
    decisions,
  };
}

function greedyPolicy(view, options) {
  const env = environment(view, options);
  const { rows, budgets, coefficients, admitted } = env;
  const discovered = new Set(view.seedIds.filter(admitted));
  const eligible = options.plan === 'C' ? options.skillPriorities : {};
  if (options.plan === 'C') {
    requireCondition(
      eligible &&
        typeof eligible === 'object' &&
        Object.entries(eligible).every(
          ([key, value]) => admitted(key) && unit(value),
        ),
      'Plan C requires bounded priorities for admitted alias rows from a verified skill.',
    );
  }
  const picked = [],
    selected = new Set(),
    trace = [];
  applyExploration(env, discovered, trace);
  let score = utility(picked, budgets, coefficients);
  for (;;) {
    const choices = [...discovered]
      .filter((id) => !selected.has(id))
      .map((id) => {
        const row = rows.get(id);
        const next = utility([...picked, row], budgets, coefficients);
        return { id, row, next, gain: next.scalar - score.scalar };
      })
      .filter(({ next }) => feasible(next, budgets));
    const positive = choices.filter(({ gain }) => gain > 1e-12);
    positive.sort((a, b) => {
      const ranked = ({ id, gain }) => gain * (1 + (eligible[id] ?? 0));
      return (
        ranked(b) - ranked(a) ||
        a.next.costs.sources - b.next.costs.sources ||
        a.next.costs.textBytes - b.next.costs.textBytes ||
        compareIds(a, b)
      );
    });
    const best = positive[0];
    if (!best) {
      const reason = choices.length
        ? 'nonpositive_marginal_utility'
        : 'no_feasible_bundle';
      trace.push({ action: 'STOP', reason });
      return {
        bundleIds: [...selected],
        trace,
        stopReason: reason,
        utility: score,
      };
    }
    picked.push(best.row);
    selected.add(best.id);
    score = best.next;
    trace.push({ action: 'SELECT', bundleId: best.id, costs: score.costs });
  }
}

/** SubgraphSelector interface. All plans consume and return snapshot-local aliases. */
export function selectSubgraphs(view, options = {}) {
  const plan = options.plan ?? 'B';
  requireCondition(plans.has(plan), 'Unknown subgraph selection plan.');
  const decoding = options.decoding ?? 'greedy';
  requireCondition(
    decoding === 'greedy' || decoding === 'beam',
    'Unknown Plan A decoding mode.',
  );
  const result =
    plan === 'A'
      ? decoding === 'beam'
        ? beamLinearPolicy(view, options)
        : linearPolicy(view, options)
      : plan === 'B'
        ? connectedCoveragePolicy(view, options)
        : options.skillActions === undefined
          ? greedyPolicy(view, { ...options, plan })
          : scriptedPolicy(view, options);
  const { bundleIds, trace, stopReason, utility } = result;
  return {
    snapshotId: view.snapshotId,
    familyId: view.familyId,
    asOfTurn: view.asOfTurn,
    plan,
    bundleIds,
    trace,
    stopReason,
    utility,
  };
}

function weightsFor(coefficients) {
  const weights = [...defaultWeights];
  weights[1] = defaultWeights[1] * coefficients.alpha;
  weights[2] = defaultWeights[2] * coefficients.beta;
  weights[3] = defaultWeights[3] * coefficients.beta;
  weights[4] = defaultWeights[4] * coefficients.gamma;
  weights[5] = defaultWeights[5] * coefficients.gamma;
  weights[6] = defaultWeights[6] * coefficients.gamma;
  return weights;
}

function emptyStopThreshold(view, options) {
  const prefix = [];
  let threshold = Infinity;
  for (;;) {
    const { decisions } = inspectLinearPolicy(view, {
      ...options,
      actions: [...prefix, { action: 'STOP' }],
    });
    const [stop, ...continuations] = decisions.at(-1).actions;
    const best = continuations.reduce(
      (best, action) => (!best || action.logit > best.logit ? action : best),
      null,
    );
    if (!best) return null;
    threshold = Math.min(threshold, best.logit - stop.logit);
    if (best.action === 'SELECT') return threshold;
    prefix.push({ action: best.action, bundleId: best.bundleId });
  }
}

async function calibrateGreedyStop(episodes, options, evaluate) {
  const offsets = new Set([0]);
  for (const view of episodes) {
    const threshold = emptyStopThreshold(view, options);
    if (threshold === null) continue;
    // Greedy keeps STOP on an exact tie. Probe both sides of its breakpoint.
    const step = Math.max(1, Math.abs(threshold)) * 1e-9;
    offsets.add(threshold - step);
    offsets.add(threshold + step);
  }
  let best;
  let rawMeanGreedyReward;
  const ordered = [...offsets].sort(
    (a, b) => Math.abs(a) - Math.abs(b) || b - a,
  );
  for (const emptyStopBias of ordered) {
    let total = 0;
    for (const view of episodes) {
      const result = selectSubgraphs(view, {
        ...options,
        plan: 'A',
        emptyStopBias,
      });
      const reward = await evaluate(result);
      requireCondition(
        Number.isFinite(reward),
        'STOP calibration requires a finite reward.',
      );
      total += reward;
    }
    const meanGreedyReward = total / episodes.length;
    if (emptyStopBias === 0) rawMeanGreedyReward = meanGreedyReward;
    if (!best || meanGreedyReward > best.meanGreedyReward + 1e-12) {
      best = { emptyStopBias, meanGreedyReward };
    }
  }
  return {
    ...best,
    rawMeanGreedyReward,
    scope: 'train',
    candidateBiases: ordered.length,
  };
}

/** Fits selector weights against a trusted train-split downstream evaluator. */
export async function trainSubgraphPolicy(episodes, options = {}) {
  const {
    familySplits,
    iterations = 50,
    samples = 6,
    learningRate = 0.15,
    seed = 1,
    evaluate,
    calibrateEmptyStop = false,
    algorithm = 'l2s',
    l2Scale = 0.06,
    gammaExp = 0.985,
    rounds,
    decoding = 'greedy',
    beamWidth = 4,
  } = options;
  requireCondition(
    Array.isArray(episodes) &&
      episodes.length > 0 &&
      familySplits &&
      count(seed) &&
      count(iterations) &&
      iterations > 0 &&
      count(samples) &&
      samples >= 2 &&
      Number.isFinite(learningRate) &&
      learningRate > 0 &&
      typeof calibrateEmptyStop === 'boolean' &&
      ['l2s', 'reinforce'].includes(algorithm) &&
      Number.isFinite(l2Scale) &&
      l2Scale >= 0 &&
      Number.isFinite(gammaExp) &&
      gammaExp > 0 &&
      gammaExp <= 1 &&
      (rounds === undefined || (count(rounds) && rounds > 0)) &&
      ['greedy', 'beam'].includes(decoding),
    'Training requires family splits, a nonempty train set, and a valid policy optimization configuration.',
  );
  requireCondition(
    typeof evaluate === 'function',
    'Plan A training requires independent train-split downstream rewards.',
  );
  const snapshots = new Set();
  for (const view of episodes) {
    requireCondition(
      Object.hasOwn(familySplits, view.familyId) &&
        familySplits[view.familyId] === 'train',
      'Numerical skill training can use only families assigned to train.',
    );
    requireCondition(
      !snapshots.has(view.snapshotId),
      'A training snapshot was supplied more than once.',
    );
    snapshots.add(view.snapshotId);
  }
  const initialWeights = weightsFor(
    environment(episodes[0], options).coefficients,
  );
  const evaluateTrajectory = async (view, trajectory) => {
    const reward = await evaluate({
      snapshotId: view.snapshotId,
      familyId: view.familyId,
      bundleIds: [...trajectory.bundleIds],
      trace: structuredClone(trajectory.trace),
      utility: structuredClone(trajectory.utility),
    });
    requireCondition(
      Number.isFinite(reward),
      'The trusted evaluator must return one finite scalar.',
    );
    return reward;
  };
  let finalWeights;
  let history;
  if (algorithm === 'l2s') {
    const envs = episodes.map((view) => ({
      view,
      env: environment(view, options),
      memo: new Map(),
    }));
    const scoreIds = async (ep, bundleIds) => {
      const key = bundleIds.join('\0');
      if (ep.memo.has(key)) return ep.memo.get(key);
      const { view, env } = ep;
      const trace = bundleIds.map((id, idx) => ({
        action: 'SELECT',
        bundleId: id,
        costs: utility(
          bundleIds.slice(0, idx + 1).map((bid) => env.rows.get(bid)),
          env.budgets,
          env.coefficients,
        ).costs,
      }));
      trace.push({ action: 'STOP', reason: 'policy_stop' });
      const util = utility(
        bundleIds.map((id) => env.rows.get(id)),
        env.budgets,
        env.coefficients,
      );
      const reward = await evaluateTrajectory(view, {
        bundleIds,
        trace,
        utility: util,
      });
      ep.memo.set(key, reward);
      return reward;
    };
    const stepState = (env, state, act) => {
      if (act.action === 'SELECT') {
        const selected = new Set(state.selected);
        selected.add(act.id);
        return {
          discovered: state.discovered,
          explored: state.explored,
          selected,
          picked: [...state.picked, env.rows.get(act.id)],
        };
      }
      const discovered = new Set(state.discovered);
      act.neighbors.forEach(({ id }) => discovered.add(id));
      const explored = new Set(state.explored);
      explored.add(act.id);
      return {
        discovered,
        explored,
        selected: state.selected,
        picked: state.picked,
      };
    };
    const greedyFromState = (env, startState, curWeights) => {
      let state = {
        discovered: new Set(startState.discovered),
        explored: new Set(startState.explored),
        selected: new Set(startState.selected),
        picked: [...startState.picked],
      };
      const maxSteps = env.budgets.maxCards + env.budgets.maxExpansions + 1;
      for (let s = 0; s < maxSteps; s++) {
        const acts = eligibleLinearActions(env, state, env.coefficients);
        let bestIdx = 0;
        let bestScore = -Infinity;
        acts.forEach((act, idx) => {
          const score = act.features.reduce(
            (sum, val, k) => sum + curWeights[k] * val,
            0,
          );
          if (score > bestScore) {
            bestScore = score;
            bestIdx = idx;
          }
        });
        if (acts[bestIdx].action === 'STOP') break;
        state = stepState(env, state, acts[bestIdx]);
      }
      return [...state.selected];
    };
    const estimateActionValues = async (ep, state, curWeights) => {
      const { view, env } = ep;
      const acts = eligibleLinearActions(env, state, env.coefficients);
      const pickedIds = [...state.selected];
      const baseR = await scoreIds(ep, pickedIds);
      const qVals = Array(acts.length).fill(baseR);
      for (let i = 1; i < acts.length; i++) {
        const act = acts[i];
        if (act.action !== 'SELECT') continue;
        const nextState = stepState(env, state, act);
        const nextIds = [...nextState.selected];
        const immR = await scoreIds(ep, nextIds);
        const rolloutIds = greedyFromState(env, nextState, curWeights);
        const rollR = rolloutIds.length ? await scoreIds(ep, rolloutIds) : baseR;
        let best1 = Math.max(immR, rollR);
        if (nextState.picked.length < env.budgets.maxCards) {
          for (const id of nextState.discovered) {
            if (nextState.selected.has(id)) continue;
            const cand = [...nextState.picked, env.rows.get(id)];
            if (!briefValueState(cand, env.budgets).feasible) continue;
            const r = await scoreIds(ep, [...nextIds, id]);
            if (r > best1) best1 = r;
          }
        }
        qVals[i] = best1;
      }
      const bestNonExpandQ = Math.max(...qVals);
      const valTargets = acts.map((_, i) => qVals[i] - baseR);
      for (let i = 1; i < acts.length; i++) {
        const act = acts[i];
        if (act.action !== 'EXPAND') continue;
        const nextState = stepState(env, state, act);
        let bestNew = baseR;
        if (nextState.picked.length < env.budgets.maxCards) {
          for (const { id } of act.neighbors) {
            if (nextState.selected.has(id)) continue;
            const cand = [...nextState.picked, env.rows.get(id)];
            if (!briefValueState(cand, env.budgets).feasible) continue;
            const r = await scoreIds(ep, [...nextState.selected, id]);
            if (r > bestNew) bestNew = r;
          }
          if (nextState.explored.size < env.budgets.maxExpansions) {
            for (const { id: neighbor } of act.neighbors) {
              for (const { id: peer } of availableNeighbors(
                env.rows.get(neighbor),
                nextState.discovered,
                env.admitted,
              )) {
                if (nextState.selected.has(peer)) continue;
                const cand = [...nextState.picked, env.rows.get(peer)];
                if (!briefValueState(cand, env.budgets).feasible) continue;
                const r =
                  gammaExp * (await scoreIds(ep, [...nextState.selected, peer]));
                if (r > bestNew) bestNew = r;
              }
            }
          }
        }
        const qExp = gammaExp * bestNew;
        qVals[i] = Math.max(baseR, qExp);
        valTargets[i] =
          qExp > bestNonExpandQ
            ? qExp - baseR
            : Math.min(0, qExp - bestNonExpandQ);
      }
      return {
        snapshotId: view.snapshotId,
        acts,
        qVals,
        valTargets,
      };
    };
    const l2sRounds =
      rounds ??
      (iterations === 1 ? 1 : Math.min(4, Math.max(2, Math.ceil(iterations / 10))));
    const gdSteps =
      iterations === 1 ? 1 : Math.min(160, Math.max(80, iterations * 4));
    const stepLr = iterations === 1 ? Math.min(0.05, learningRate) : Math.min(0.05, learningRate);
    const l2Vector = initialWeights.map((_, index) =>
      index === 10 ? Math.max(0.15, l2Scale) : l2Scale,
    );
    let weights = [...initialWeights];
    const stateMap = new Map();
    const upsertState = async (ep, state, curWeights) => {
      const key = `${ep.view.snapshotId}|${[...state.selected].join(',')}|${[...state.explored].sort().join(',')}`;
      const record = await estimateActionValues(ep, state, curWeights);
      stateMap.set(key, record);
      return record;
    };
    history = [];
    for (let round = 0; round < l2sRounds; round++) {
      for (const ep of envs) {
        const initState = {
          discovered: new Set(ep.view.seedIds.filter(ep.env.admitted)),
          explored: new Set(),
          selected: new Set(),
          picked: [],
        };
        let state = initState;
        const maxSteps = ep.env.budgets.maxCards + ep.env.budgets.maxExpansions + 1;
        for (let step = 0; step < maxSteps; step++) {
          const rec = await upsertState(ep, state, weights);
          const { acts, qVals } = rec;
          let chosenIndex = 0;
          if (round === 0) {
            let bestQ = -Infinity;
            qVals.forEach((q, idx) => {
              if (q > bestQ + 1e-12) {
                bestQ = q;
                chosenIndex = idx;
              }
            });
          } else {
            let bestScore = -Infinity;
            acts.forEach((act, idx) => {
              const s = act.features.reduce(
                (sum, val, k) => sum + weights[k] * val,
                0,
              );
              if (s > bestScore) {
                bestScore = s;
                chosenIndex = idx;
              }
            });
          }
          if (acts[chosenIndex].action === 'STOP') break;
          state = stepState(ep.env, state, acts[chosenIndex]);
        }
        if (round === 0) {
          const rec0 = await upsertState(ep, initState, weights);
          let bestSelect = -1;
          let bestSelectQ = -Infinity;
          rec0.acts.forEach((act, idx) => {
            if (act.action === 'SELECT' && rec0.qVals[idx] > bestSelectQ) {
              bestSelectQ = rec0.qVals[idx];
              bestSelect = idx;
            }
          });
          if (bestSelect !== -1) {
            await upsertState(
              ep,
              stepState(ep.env, initState, rec0.acts[bestSelect]),
              weights,
            );
          }
        }
      }
      const dataset = [...stateMap.values()];
      const countBySnap = new Map();
      for (const row of dataset) {
        countBySnap.set(
          row.snapshotId,
          (countBySnap.get(row.snapshotId) ?? 0) + 1,
        );
      }
      weights = [...initialWeights];
      const m = Array(weights.length).fill(0);
      const v = Array(weights.length).fill(0);
      for (let t = 1; t <= gdSteps; t++) {
        const g = weights.map(
          (weight, k) => l2Vector[k] * (weight - initialWeights[k]),
        );
        for (const { snapshotId, acts, qVals, valTargets } of dataset) {
          const epW = 1 / (envs.length * countBySnap.get(snapshotId));
          const stopF = acts[0].features;
          const scores = acts.map((act) =>
            act.features.reduce((sum, val, k) => sum + weights[k] * val, 0),
          );
          const stopS = scores[0];
          const nA = acts.length;
          for (let i = 1; i < nA; i++) {
            const err = scores[i] - stopS - valTargets[i];
            const dHuber =
              Math.abs(err) <= 0.2 ? err : 0.2 * Math.sign(err);
            const coeff = (epW * 0.8 * dHuber) / Math.max(1, nA - 1);
            for (let k = 0; k < weights.length; k++) {
              g[k] += coeff * (acts[i].features[k] - stopF[k]);
            }
          }
          const maxQ = Math.max(...qVals);
          for (let i = 0; i < nA; i++) {
            if (qVals[i] < maxQ - 0.03) continue;
            for (let j = 0; j < nA; j++) {
              const gap = qVals[i] - qVals[j];
              if (gap <= 0.01) continue;
              const diff = scores[i] - scores[j] - 0.2 * gap;
              const beta = 5;
              const sig =
                1 / (1 + Math.exp(Math.min(30, Math.max(-30, beta * diff))));
              const coeff = -(epW * 1.5 * gap * beta * sig) / nA;
              for (let k = 0; k < weights.length; k++) {
                g[k] += coeff * (acts[i].features[k] - acts[j].features[k]);
              }
            }
          }
        }
        for (let k = 0; k < weights.length; k++) {
          m[k] = 0.9 * m[k] + 0.1 * g[k];
          v[k] = 0.999 * v[k] + 0.001 * g[k] * g[k];
          const mHat = m[k] / (1 - Math.pow(0.9, t));
          const vHat = v[k] / (1 - Math.pow(0.999, t));
          weights[k] = Math.max(
            -20,
            Math.min(20, weights[k] - (stepLr * mHat) / (Math.sqrt(vHat) + 1e-8)),
          );
        }
      }
      let roundReward = 0;
      for (const ep of envs) {
        const trajectory = selectSubgraphs(ep.view, {
          plan: 'A',
          weights,
          coefficients: options.coefficients,
          decoding,
          beamWidth,
        });
        roundReward += await evaluateTrajectory(ep.view, trajectory);
      }
      history.push(roundReward / envs.length);
    }
    finalWeights = weights;
  } else {
    let randomState = seed >>> 0;
    const random = () => {
      randomState = (Math.imul(1664525, randomState) + 1013904223) >>> 0;
      return randomState / 4294967296;
    };
    const gaussian = () => {
      const u1 = Math.max(1e-9, random());
      const u2 = random();
      return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    };
    const weights = [...initialWeights];
    const priorDecay = [
      0.08, 0.08, 0.08, 0.005, 0.005, 0.005, 0.04, 0.04, 0.02, 0.04, 0.12, 0.04,
      0.08, 0.02, 0.005,
    ];
    const perturbationScale = [
      0.4, 1, 1, 0.8, 0.8, 0.8, 0.8, 0.6, 0.8, 0.8, 0.2, 0.5, 0.4, 0.6, 1,
    ];
    const regularizationPenalty = (candidate) =>
      candidate.reduce(
        (sum, value, index) =>
          sum + 0.5 * priorDecay[index] * (value - initialWeights[index]) ** 2,
        0,
      );
    const evaluateGreedy = async (candidateWeights) => {
      let total = 0;
      for (const view of episodes) {
        const trajectory = linearPolicy(view, {
          weights: candidateWeights,
          coefficients: options.coefficients,
        });
        total += await evaluateTrajectory(view, trajectory);
      }
      return total / episodes.length;
    };
    let best =
      iterations > 1
        ? await (async () => {
            const greedy = await evaluateGreedy(weights);
            return { weights: [...weights], objective: greedy };
          })()
        : null;
    history = [];
    for (let iteration = 0; iteration < iterations; iteration++) {
      let iterationReward = 0;
      for (const view of episodes) {
        const batch = [];
        for (let sample = 0; sample < samples; sample++) {
          const trajectory = linearPolicy(
            view,
            { weights, coefficients: options.coefficients },
            random,
          );
          const reward = await evaluateTrajectory(view, trajectory);
          batch.push({ reward, gradient: trajectory.gradient });
        }
        const sum = batch.reduce((total, { reward }) => total + reward, 0);
        const mean = sum / samples;
        const variance =
          batch.reduce((total, { reward }) => total + (reward - mean) ** 2, 0) /
          samples;
        const scale = iterations > 1 ? Math.max(0.15, Math.sqrt(variance)) : 1;
        for (let i = 0; i < weights.length; i++) {
          const pg =
            batch.reduce((total, row) => {
              const advantage =
                (row.reward - (sum - row.reward) / (samples - 1)) / scale;
              return total + advantage * row.gradient[i];
            }, 0) / samples;
          const update =
            iterations > 1
              ? pg - priorDecay[i] * (weights[i] - initialWeights[i])
              : pg;
          weights[i] = Math.max(
            -20,
            Math.min(20, weights[i] + learningRate * update),
          );
        }
        iterationReward += mean;
      }
      history.push(iterationReward / episodes.length);
      if (iterations > 1) {
        const currentGreedy = await evaluateGreedy(weights);
        const currentObjective = currentGreedy - regularizationPenalty(weights);
        if (currentObjective > best.objective + 1e-12)
          best = { weights: [...weights], objective: currentObjective };
        const sigma = 0.28 * (1 - 0.5 * (iteration / iterations));
        const base = [...best.weights];
        const perturbations = Math.max(2, Math.floor(samples / 2));
        for (let pair = 0; pair < perturbations; pair++) {
          const eps = Array.from(
            { length: weights.length },
            (_, index) => perturbationScale[index] * gaussian(),
          );
          for (const sign of [1, -1]) {
            const candidate = base.map((weight, index) =>
              Math.max(
                -20,
                Math.min(20, weight + sign * sigma * eps[index]),
              ),
            );
            const candidateGreedy = await evaluateGreedy(candidate);
            const candidateObjective =
              candidateGreedy - regularizationPenalty(candidate);
            if (candidateObjective > best.objective + 1e-12)
              best = { weights: candidate, objective: candidateObjective };
          }
        }
        for (let i = 0; i < weights.length; i++) {
          weights[i] = 0.75 * weights[i] + 0.25 * best.weights[i];
        }
      }
    }
    finalWeights = best ? best.weights : weights;
  }
  const deployment = calibrateEmptyStop
    ? await calibrateGreedyStop(
        episodes,
        {
          weights: finalWeights,
          coefficients: options.coefficients,
          decoding,
          beamWidth,
        },
        evaluate,
      )
    : null;
  return {
    version: SUBGRAPH_POLICY_VERSION,
    algorithm,
    seed,
    iterations,
    samples,
    weights: finalWeights,
    featureNames: [...SUBGRAPH_POLICY_FEATURE_NAMES],
    rewardSource: 'train-split-downstream-utility',
    trainingFamilyIds: [
      ...new Set(episodes.map(({ familyId }) => familyId)),
    ].sort((a, b) => a.localeCompare(b)),
    meanTrainReward: history,
    ...(deployment ? { deployment } : {}),
  };
}
