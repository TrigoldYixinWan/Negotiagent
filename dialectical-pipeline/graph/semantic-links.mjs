import {
  buildIndexes,
  codePointSlice,
  semanticArrow,
} from '../../public/graded/adapter.mjs';
import {
  dialecticalGraphVersion,
  validateDialecticalAnchor,
  validateDialecticalSnapshot,
} from './dialectical-graph.mjs';

const relationTypes = new Set([
  'explanation',
  'condition',
  'requirement',
  'contradiction',
  'incompatible_requirements',
  'agreement',
  'rejection',
  'answer',
  'correction',
  'commitment',
  'targeted_attack',
  'temporal_update',
  'conditional_scope',
  'support',
  'conflict',
]);
const functionTypes = new Set([
  'reason',
  'condition',
  'requirement',
  'prohibition',
  'conditional_commitment',
  'acceptance',
  'rejection',
  'positive_answer',
  'negative_answer',
]);
const arms = ['text', 'graph_text', 'graph_links'];
const argumentArms = ['graph_text', 'graph_generic', 'graph_links'];
const targetKinds = new Set(['premise', 'inference', 'conclusion']);

function pairKey(from, to) {
  return JSON.stringify(from < to ? [from, to] : [to, from]);
}

function publicSpan({ sentence_id, start, end, quote }) {
  return { sentence_id, start, end, quote };
}

function terms(text) {
  return new Set(
    text
      .normalize('NFKC')
      .toLowerCase()
      .match(/\p{Script=Han}|[\p{L}\p{N}]+/gu) || [],
  );
}

export function indexSemanticLinks(graph) {
  if (graph?.schemaVersion === dialecticalGraphVersion) {
    graph = dialecticalEvaluatorProjection(indexDialecticalGraph(graph));
  }
  if (!Array.isArray(graph?.sentences)) {
    throw new Error(
      'A canonical graph with a sentences collection is required.',
    );
  }
  const { sentenceById } = buildIndexes({ sentences: graph.sentences });
  if (sentenceById.size !== graph.sentences.length) {
    throw new Error('Source IDs must be unique.');
  }
  const sources = new Map();
  const sourceTerms = new Map();
  for (const [id, sentence] of sentenceById) {
    if (typeof id !== 'string' || typeof sentence.text !== 'string') {
      throw new Error('Each source must have a string ID and text.');
    }
    sources.set(id, { id, text: sentence.text });
    sourceTerms.set(id, terms(sentence.text));
  }

  const linksBySource = new Map();
  const validSpan = (span) => {
    if (!span || typeof span !== 'object') return false;
    const { sentence_id: id, start, end, quote } = span;
    const source = sources.get(id);
    return (
      source &&
      typeof quote === 'string' &&
      quote.length > 0 &&
      Number.isInteger(start) &&
      Number.isInteger(end) &&
      start >= 0 &&
      end > start &&
      end - start === Array.from(quote).length &&
      codePointSlice(source.text, start, end) === quote
    );
  };

  function addLink(link, spans, conditionIds = []) {
    const endpoints = [link.from, link.to];
    if (link.from === link.to || !spans.every(validSpan)) return;
    const evidenceIds = new Set(spans.map((span) => span.sentence_id));
    // Keep linked propositions and their declared conditions together.
    for (const id of endpoints) {
      const sentence = sentenceById.get(id);
      if (!sentence) return;
      for (const prop of sentence.propositions || []) {
        if (!(prop.evidence || []).every(validSpan)) return;
        for (const span of prop.evidence || [])
          evidenceIds.add(span.sentence_id);
        for (const condition of prop.conditions || []) {
          if (
            !condition.quote ||
            !sources.get(condition.sentence_id)?.text.includes(condition.quote)
          ) {
            return;
          }
          evidenceIds.add(condition.sentence_id);
        }
      }
    }
    const scopeIds = [...new Set([...link.scopeIds, ...conditionIds])];
    const required = new Set([...endpoints, ...scopeIds, ...evidenceIds]);
    if (![...required].every((id) => sources.has(id))) return;
    const item = {
      link: { ...link, scopeIds, evidenceIds: [...evidenceIds] },
      required,
    };
    for (const id of endpoints) {
      if (!linksBySource.has(id)) linksBySource.set(id, []);
      linksBySource.get(id).push(item);
    }
  }

  for (const act of graph.functions || []) {
    if (
      !functionTypes.has(act.function_type) ||
      act.status !== 'resolved' ||
      act.speaker_resolution !== 'resolved' ||
      !act.speaker ||
      !act.speaker_evidence?.length ||
      !act.source_quote ||
      !sources.get(act.source_sentence_id)?.text.includes(act.source_quote)
    )
      continue;
    const scopeIds = act.scope_sentence_ids || [];
    const targets = act.target_sentence_ids || [];
    if (
      !scopeIds.includes(act.source_sentence_id) ||
      !targets.every((id) => scopeIds.includes(id))
    )
      continue;
    const conditionLocations = (act.condition_quotes || []).map((quote) =>
      scopeIds.filter((id) => quote && sources.get(id)?.text.includes(quote)),
    );
    if (
      conditionLocations.some((hits) => hits.length !== 1) ||
      (act.function_type === 'conditional_commitment' &&
        !conditionLocations.length)
    )
      continue;
    for (const target of targets) {
      addLink(
        {
          type: act.function_type,
          from: act.source_sentence_id,
          to: target,
          directed: true,
          scopeIds,
          actor: act.speaker,
        },
        act.speaker_evidence,
        conditionLocations.flat(),
      );
    }
  }

  for (const edge of graph.semantic_edges || []) {
    if (
      !relationTypes.has(edge.relation_type) ||
      edge.status !== 'reviewed' ||
      edge.resolution_status !== 'resolved' ||
      !['source_to_target', 'target_to_source', 'symmetric'].includes(
        edge.direction,
      )
    )
      continue;
    const evidence = edge.evidence || [];
    if (
      ![edge.source, edge.target].every((id) =>
        evidence.some((span) => span.sentence_id === id),
      )
    )
      continue;
    addLink(
      {
        type: edge.relation_type,
        ...semanticArrow(edge),
        scopeIds: edge.scope_sentence_ids || [],
      },
      evidence,
    );
  }
  const argumentLinksBySource = new Map();
  const instances = graph.argument_instances;
  if (instances !== undefined) {
    if (!Array.isArray(instances))
      throw new Error('argument_instances must be an array.');
    const instanceIds = new Set();
    for (const instance of instances) {
      if (!instance || typeof instance.id !== 'string' || !instance.id) {
        throw new Error('Each argument instance must have a nonempty ID.');
      }
      if (instanceIds.has(instance.id)) {
        throw new Error('Argument instance IDs must be unique.');
      }
      instanceIds.add(instance.id);
      const item = projectArgumentLink(instance, sources, validSpan);
      if (!item) continue;
      // Attach to both endpoints. The stored direction remains part of the link.
      for (const id of [item.generic.from, item.generic.to]) {
        if (!argumentLinksBySource.has(id)) argumentLinksBySource.set(id, []);
        argumentLinksBySource.get(id).push(item);
      }
    }
  }
  return {
    sources,
    sourceTerms,
    linksBySource,
    argumentLinksBySource,
    hasArgumentInstances: Array.isArray(instances),
  };
}

function projectArgumentLink(instance, sources, validSpan) {
  const {
    id,
    from,
    to,
    type,
    directed,
    status,
    source_anchor: sourceAnchor,
    target_anchor: targetAnchor,
    actor,
    actor_evidence: actorEvidence = [],
    target_kind: targetKind,
    conditions = [],
    scope_ids: scopeIds = [],
    evidence_ids: evidenceIds = [],
    evidence = [],
  } = instance;
  if (
    status !== 'resolved' ||
    from === to ||
    typeof directed !== 'boolean' ||
    !(relationTypes.has(type) || functionTypes.has(type)) ||
    ![scopeIds, evidenceIds, evidence, actorEvidence, conditions].every(
      Array.isArray,
    ) ||
    ![...evidence, ...actorEvidence, ...conditions].every(validSpan) ||
    !conditions.every(
      ({ applies_to }) => applies_to === 'source' || applies_to === 'target',
    )
  )
    return null;
  if (
    (sourceAnchor != null &&
      (!validSpan(sourceAnchor) || sourceAnchor.sentence_id !== from)) ||
    (targetAnchor != null &&
      (!validSpan(targetAnchor) || targetAnchor.sentence_id !== to))
  )
    return null;
  const required = new Set([
    from,
    to,
    ...scopeIds,
    ...evidenceIds,
    ...[...evidence, ...actorEvidence, ...conditions].map(
      ({ sentence_id }) => sentence_id,
    ),
  ]);
  if (![...required].every((sourceId) => sources.has(sourceId))) return null;

  const generic = { type, from, to, directed };
  const annotation = {};
  if (sourceAnchor) annotation.sourceAnchor = publicSpan(sourceAnchor);
  if (targetAnchor) annotation.targetAnchor = publicSpan(targetAnchor);
  if (typeof actor === 'string' && actor.trim() && actorEvidence.length) {
    annotation.actor = actor;
    annotation.actorEvidence = actorEvidence.map(publicSpan);
  }
  if (sourceAnchor && targetAnchor && targetKinds.has(targetKind))
    annotation.targetKind = targetKind;
  if (conditions.length)
    annotation.conditions = conditions.map((span) => ({
      ...publicSpan(span),
      appliesTo: span.applies_to,
    }));
  if (scopeIds.length) annotation.scopeIds = scopeIds;
  return { id, generic, annotation, required };
}

function rankSources(index, task) {
  if (
    !Array.isArray(task.allowedSourceIds) ||
    !task.allowedSourceIds.every((id) => index.sources.has(id))
  ) {
    throw new Error('Task must declare a valid source allowlist.');
  }
  const allowed = new Set(task.allowedSourceIds);
  if (task.rankedSourceIds !== undefined) {
    if (
      !Array.isArray(task.rankedSourceIds) ||
      !task.rankedSourceIds.every((id) => allowed.has(id))
    ) {
      throw new Error('Retriever ranking must use allowed sources only.');
    }
    return { allowed, ranked: [...new Set(task.rankedSourceIds)] };
  }
  const queryTerms = terms(task.query);
  const ranked = [...allowed].map((id) => ({
    id,
    score: [...queryTerms].filter((term) => index.sourceTerms.get(id).has(term))
      .length,
  }));
  ranked.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return {
    allowed,
    ranked: ranked.filter(({ score }) => score > 0).map(({ id }) => id),
  };
}

const byteCount = (sources, links) =>
  Buffer.byteLength(JSON.stringify({ sources, links }));

export function planSemanticLinkArm(
  index,
  task,
  { maxContextBytes = 12_000, maxSources = 8, maxSeeds = 2 } = {},
  arm,
) {
  if (
    !arms.includes(arm) ||
    typeof task?.query !== 'string' ||
    !task.query.trim() ||
    ![maxContextBytes, maxSources, maxSeeds].every(
      (value) => Number.isSafeInteger(value) && value > 0,
    ) ||
    maxContextBytes < byteCount([], [])
  ) {
    throw new Error(
      'A known arm, query and valid context budget are required.',
    );
  }
  const { allowed, ranked } = rankSources(index, task);
  const sources = [];
  const sourceIds = new Set();
  const links = [];
  const linkKeys = new Set();

  // Commit an edge and all of its required sources in the same budget check.
  function pack(ids, link) {
    const additions = [...ids].filter((id) => !sourceIds.has(id));
    const next = additions.map((id) => index.sources.get(id));
    const packedLinks = link ? [...links, link] : links;
    if (
      sources.length + next.length > maxSources ||
      byteCount([...sources, ...next], packedLinks) > maxContextBytes
    )
      return false;
    additions.forEach((id) => sourceIds.add(id));
    sources.push(...next);
    if (link) links.push(link);
    return true;
  }

  if (arm !== 'text') {
    const seeds = ranked.slice(0, maxSeeds).filter((id) => pack([id]));
    for (const id of seeds) {
      for (const { link, required } of index.linksBySource.get(id) || []) {
        const key = JSON.stringify(link);
        if (linkKeys.has(key) || ![...required].every((id) => allowed.has(id)))
          continue;
        if (pack(required, link)) linkKeys.add(key);
      }
    }
  }
  for (const id of ranked) pack([id]);
  const visibleLinks = arm === 'graph_links' ? links : [];
  return {
    sources,
    links: visibleLinks,
    contextBytes: byteCount(sources, visibleLinks),
  };
}

export function planSemanticLinkArms(index, task, options) {
  return Object.fromEntries(
    arms.map((arm) => [arm, planSemanticLinkArm(index, task, options, arm)]),
  );
}

export function planMaskedArgumentArm(
  index,
  task,
  { maxContextBytes = 12_000, maxSources = 8, packing = 'independent' } = {},
  arm,
) {
  if (!index.hasArgumentInstances)
    throw new Error(
      'Project argument_instances before running argument-fields.',
    );
  if (
    !argumentArms.includes(arm) ||
    !['independent', 'shared_link_pool'].includes(packing) ||
    ![maxContextBytes, maxSources].every(
      (value) => Number.isSafeInteger(value) && value > 0,
    )
  )
    throw new Error(
      'A known argument arm and valid context budget are required.',
    );

  const allowed = new Set(task.allowedSourceIds);
  const fixed = new Set(task.evidenceSourceIds);
  if (
    !Array.isArray(task.evidenceSourceIds) ||
    !fixed.size ||
    fixed.size !== task.evidenceSourceIds.length ||
    fixed.size > maxSources ||
    ![...fixed].every((id) => allowed.has(id) && index.sources.has(id))
  )
    throw new Error(
      'Fixed evidence must be unique, allowed and fit the source cap.',
    );
  const sources = task.evidenceSourceIds.map((id) => index.sources.get(id));
  if (byteCount(sources, []) > maxContextBytes)
    throw new Error('Fixed source evidence exceeds the context budget.');

  if (
    !Array.isArray(task.maskedSourcePairs) ||
    !task.maskedSourcePairs.length ||
    task.maskedSourcePairs.some(
      (pair) =>
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        pair[0] === pair[1] ||
        !pair.every((id) => allowed.has(id) && index.sources.has(id)),
    )
  )
    throw new Error(
      'Specify distinct, allowed endpoints for each masked source pair.',
    );
  const blocked = new Set(
    task.maskedSourcePairs.map(([from, to]) => pairKey(from, to)),
  );

  const groups = new Map();
  const seen = new Set();
  let maskedLinkCount = 0;
  for (const sourceId of fixed) {
    for (const {
      id,
      generic,
      annotation,
      required,
    } of index.argumentLinksBySource.get(sourceId) || []) {
      if (seen.has(id)) continue;
      seen.add(id);
      if (blocked.has(pairKey(generic.from, generic.to))) {
        maskedLinkCount += 1;
        continue;
      }
      if (![...required].every((id) => fixed.has(id))) continue;
      const key = JSON.stringify(generic);
      if (!groups.has(key))
        groups.set(key, { generic, annotations: new Map() });
      const group = groups.get(key);
      if (Object.keys(annotation).length)
        group.annotations.set(JSON.stringify(annotation), annotation);
    }
  }

  const full = [];
  const coarse = [];
  for (const { generic, annotations } of groups.values()) {
    const annotated = { ...generic, annotations: [...annotations.values()] };
    const fineFits =
      byteCount(sources, [...full, annotated]) <= maxContextBytes;
    if (fineFits) full.push(annotated);
    if (
      packing === 'shared_link_pool'
        ? fineFits
        : byteCount(sources, [...coarse, generic]) <= maxContextBytes
    )
      coarse.push(generic);
  }
  const links =
    arm === 'graph_links' ? full : arm === 'graph_generic' ? coarse : [];
  const fineAnnotations = full.flatMap(({ annotations }) => annotations);
  return {
    sources,
    links,
    contextBytes: byteCount(sources, links),
    maskedLinkCount,
    fineFieldCounts: {
      actor: fineAnnotations.filter(({ actor }) => actor !== undefined).length,
      targetKind: fineAnnotations.filter(
        ({ targetKind }) => targetKind !== undefined,
      ).length,
      conditions: fineAnnotations.filter(({ conditions }) => conditions?.length)
        .length,
    },
  };
}

function dialecticalScope(index, anchors) {
  const passageIds = new Set();
  for (const anchor of anchors) {
    if (!validateDialecticalAnchor(anchor, index.documentById)) return null;
    const passage = index.passagesByDocument
      .get(anchor.documentId)
      ?.find(
        (item) =>
          item.anchor.start <= anchor.start && item.anchor.end >= anchor.end,
      );
    if (!passage) return null;
    passageIds.add(passage.id);
  }
  return passageIds;
}

export function indexDialecticalGraph(graph) {
  if (
    graph?.schemaVersion !== dialecticalGraphVersion ||
    !validateDialecticalSnapshot(graph) ||
    ![
      graph.documents,
      graph.passages,
      graph.propositions,
      graph.edges,
      graph.contains,
    ].every(Array.isArray)
  ) {
    throw new Error('Expected a sealed dialectical graph.');
  }
  const uniqueIndex = (records) => {
    const map = new Map();
    for (const record of records) {
      if (typeof record?.id !== 'string' || !record.id || map.has(record.id)) {
        throw new Error(
          'Dialectical nodes and edges require unique identifiers per layer.',
        );
      }
      map.set(record.id, record);
    }
    return map;
  };
  const documentById = uniqueIndex(graph.documents);
  const passageById = uniqueIndex(graph.passages);
  const passagesByDocument = new Map();
  for (const passage of passageById.values()) {
    if (
      !validateDialecticalAnchor(passage.anchor, documentById) ||
      passage.anchor.documentId !== passage.documentId ||
      passage.anchor.quote !== passage.text
    ) {
      throw new Error('Invalid dialectical passage span.');
    }
    if (!passagesByDocument.has(passage.documentId))
      passagesByDocument.set(passage.documentId, []);
    passagesByDocument.get(passage.documentId).push(passage);
  }
  const index = {
    documentById,
    passageById,
    passagesByDocument,
    propositionById: new Map(),
    edgeById: new Map(),
    propositionScope: new Map(),
    edgeScope: new Map(),
  };
  const contains = new Set(
    graph.contains
      .filter(({ type }) => type === 'contains')
      .map(({ passageId, propositionId }) =>
        JSON.stringify([passageId, propositionId]),
      ),
  );
  for (const proposition of uniqueIndex(graph.propositions).values()) {
    if (proposition.status !== 'resolved') continue;
    if (
      !Array.isArray(proposition.anchors) ||
      !proposition.anchors.length ||
      !Array.isArray(proposition.conditions) ||
      typeof proposition.text !== 'string' ||
      !proposition.text.trim() ||
      !contains.has(JSON.stringify([proposition.passageId, proposition.id]))
    )
      continue;
    const required = dialecticalScope(index, [
      ...proposition.anchors,
      ...proposition.conditions,
    ]);
    if (!required?.has(proposition.passageId)) continue;
    index.propositionById.set(proposition.id, proposition);
    index.propositionScope.set(proposition.id, required);
  }
  for (const edge of uniqueIndex(graph.edges).values()) {
    if (
      edge.status !== 'resolved' ||
      edge.from === edge.to ||
      !relationTypes.has(edge.type) ||
      typeof edge.directed !== 'boolean' ||
      !Array.isArray(edge.anchors) ||
      !edge.anchors.length ||
      !Array.isArray(edge.conditions) ||
      !edge.conditions.every((item) =>
        ['source', 'target'].includes(item?.appliesTo),
      ) ||
      (edge.actor != null && !edge.actorAnchor) ||
      (edge.attributedActor != null && !edge.attributedActorAnchor) ||
      (edge.type === 'conditional_scope' && !edge.conditions.length) ||
      !index.propositionById.has(edge.from) ||
      !index.propositionById.has(edge.to)
    )
      continue;
    const required = dialecticalScope(index, [
      ...edge.anchors,
      ...edge.conditions.map(({ anchor }) => anchor),
      ...[edge.actorAnchor, edge.attributedActorAnchor].filter(Boolean),
    ]);
    if (
      !required?.has(index.propositionById.get(edge.from).passageId) ||
      !required.has(index.propositionById.get(edge.to).passageId)
    )
      continue;
    for (const propositionId of [edge.from, edge.to]) {
      for (const passageId of index.propositionScope.get(propositionId))
        required.add(passageId);
    }
    index.edgeById.set(edge.id, edge);
    index.edgeScope.set(edge.id, required);
  }
  return index;
}

function dialecticalEvaluatorProjection(index) {
  function project(anchor) {
    const passage = index.passagesByDocument
      .get(anchor.documentId)
      .find(
        (item) =>
          item.anchor.start <= anchor.start && item.anchor.end >= anchor.end,
      );
    return {
      sentence_id: passage.id,
      start: anchor.start - passage.anchor.start,
      end: anchor.end - passage.anchor.start,
      quote: anchor.quote,
    };
  }
  const argumentInstances = [];
  for (const edge of index.edgeById.values()) {
    const from = index.propositionById.get(edge.from).passageId;
    const to = index.propositionById.get(edge.to).passageId;
    if (from === to) continue;
    const evidence = edge.anchors.map(project);
    const conditions = edge.conditions.map(({ anchor, appliesTo }) => ({
      ...project(anchor),
      applies_to: appliesTo,
    }));
    argumentInstances.push({
      id: edge.id,
      from,
      to,
      type: edge.type,
      directed: edge.directed,
      status: edge.status,
      source_anchor: evidence.find(({ sentence_id }) => sentence_id === from),
      target_anchor: evidence.find(({ sentence_id }) => sentence_id === to),
      actor: edge.actor,
      actor_evidence: edge.actorAnchor ? [project(edge.actorAnchor)] : [],
      target_kind: edge.targetKind,
      conditions,
      evidence,
      scope_ids: [...index.edgeScope.get(edge.id)],
    });
  }
  return {
    sentences: [...index.passageById.values()],
    argument_instances: argumentInstances,
  };
}

function vectorScore(a, b) {
  if (
    !Array.isArray(a) ||
    !Array.isArray(b) ||
    !a.length ||
    a.length !== b.length ||
    !a.every(Number.isFinite) ||
    !b.every(Number.isFinite)
  )
    return 0;
  const norm = Math.hypot(...a) * Math.hypot(...b);
  return norm
    ? Math.max(0, a.reduce((sum, x, i) => sum + x * b[i], 0) / norm)
    : 0;
}

/** Restart mass is shared between the raw passage and proposition layers. */
export function retrieveDialecticalGraph(
  index,
  query,
  {
    method = 'ppr',
    queryEmbedding,
    embeddingByNodeId = new Map(),
    maxSeeds = 3,
    maxPassages = 8,
    iterations = 25,
    restart = 0.2,
  } = {},
) {
  if (
    !['ppr', 'direct'].includes(method) ||
    typeof query !== 'string' ||
    !query.trim() ||
    ![maxSeeds, maxPassages, iterations].every(
      (count) => Number.isSafeInteger(count) && count > 0,
    ) ||
    !(restart > 0 && restart <= 1)
  )
    throw new Error('Invalid dialectical retrieval configuration.');
  const passageKey = (id) => `passage:${id}`;
  const propositionKey = (id) => `proposition:${id}`;
  const queryTerms = terms(query);
  const rank = (records, key) =>
    [...records]
      .map(({ id, text }) => {
        const nodeTerms = terms(text);
        const overlap = [...queryTerms].filter((term) =>
          nodeTerms.has(term),
        ).length;
        const sparse =
          nodeTerms.size && queryTerms.size
            ? overlap / Math.sqrt(nodeTerms.size * queryTerms.size)
            : 0;
        const dense = vectorScore(
          queryEmbedding,
          embeddingByNodeId.get(key(id)) ?? embeddingByNodeId.get(id),
        );
        return { id: key(id), score: sparse + dense };
      })
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const passageRank = rank(index.passageById.values(), passageKey);
  const propositionRank = rank(index.propositionById.values(), propositionKey);
  const seedLayers = [passageRank, propositionRank]
    .map((items) => items.filter(({ score }) => score > 0).slice(0, maxSeeds))
    .filter((items) => items.length);
  const seeds = new Map();
  for (const layer of seedLayers) {
    const mass = layer.reduce((sum, { score }) => sum + score, 0);
    for (const { id, score } of layer)
      seeds.set(id, score / mass / seedLayers.length);
  }
  const adjacency = new Map(
    [...passageRank, ...propositionRank].map(({ id }) => [id, new Map()]),
  );
  function link(from, to, amount) {
    const neighbors = adjacency.get(from);
    neighbors.set(to, (neighbors.get(to) ?? 0) + amount);
  }
  for (const proposition of index.propositionById.values()) {
    const a = propositionKey(proposition.id);
    for (const passageId of index.propositionScope.get(proposition.id)) {
      const b = passageKey(passageId);
      link(a, b, 1);
      link(b, a, 1);
    }
  }
  for (const { from, to, directed } of index.edgeById.values()) {
    const a = propositionKey(from),
      b = propositionKey(to);
    link(a, b, 1);
    link(b, a, directed ? 0.5 : 1);
  }
  let scores = new Map(seeds);
  if (method === 'ppr') {
    for (let step = 0; step < iterations; step++) {
      const next = new Map(
        [...seeds].map(([id, mass]) => [id, restart * mass]),
      );
      let danglingMass = 0;
      for (const [id, mass] of scores) {
        const neighbors = adjacency.get(id);
        const weight = [...neighbors.values()].reduce(
          (sum, value) => sum + value,
          0,
        );
        if (weight === 0) danglingMass += mass;
        for (const [peer, value] of neighbors) {
          next.set(
            peer,
            (next.get(peer) ?? 0) + ((1 - restart) * mass * value) / weight,
          );
        }
      }
      for (const [id, mass] of seeds)
        next.set(id, next.get(id) + (1 - restart) * danglingMass * mass);
      scores = next;
    }
  } else {
    scores = new Map(
      [...passageRank, ...propositionRank].map(({ id, score }) => [id, score]),
    );
  }
  const picked = [...index.passageById.values()]
    .filter(({ id }) => (scores.get(passageKey(id)) ?? 0) > 0)
    .sort(
      (a, b) =>
        scores.get(passageKey(b.id)) - scores.get(passageKey(a.id)) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, maxPassages);
  const pickedIds = new Set(picked.map(({ id }) => id));
  const closed = (ids) => [...ids].every((id) => pickedIds.has(id));
  return {
    passages: picked,
    propositions: [...index.propositionById.values()].filter(({ id }) =>
      closed(index.propositionScope.get(id)),
    ),
    edges: [...index.edgeById.values()].filter(({ id }) =>
      closed(index.edgeScope.get(id)),
    ),
    seedIds: [...seeds.keys()],
    scores: Object.fromEntries(scores),
  };
}
