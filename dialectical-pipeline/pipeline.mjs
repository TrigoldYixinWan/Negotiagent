import {
  buildDialecticalGraph,
  isSubstantiveProposition,
  purifyDialecticalPropositions,
  validateDialecticalAnchor,
  validateDialecticalSnapshot,
} from './graph/dialectical-graph.mjs';
import {
  buildDecisionBrief,
  buildDecisionCard,
  decisionCardText,
  renderDecisionBrief,
  synthesizeDecisionCards,
} from './rendering/decision-cards.mjs';
import {
  createSubgraphControlView,
  selectSubgraphs,
} from './selection/subgraph-selector.mjs';
import { rankHybridPassages } from './graph/hybrid-retrieval.mjs';
import {
  indexDialecticalGraph,
  retrieveDialecticalGraph,
} from './graph/semantic-links.mjs';
import {
  scorePreparationDiagnostics,
  scorePreparationSet,
} from './evaluation/negotiation-prep-replay.mjs';
import { runNegotiationChatbotComparison } from './evaluation/negotiation-chatbot-baselines.mjs';

export const assistanceMode = 'dialectical_assist';
const conflictTypes = new Set([
  'contradiction',
  'incompatible_requirements',
  'targeted_attack',
  'conflict',
]);
const bound = (n) => Math.max(0, Math.min(n, 1));
const key = ({ documentId, start, end }) =>
  JSON.stringify([documentId, start, end]);
const uniqueAnchors = (anchors) => [
  ...new Map(anchors.map((anchor) => [key(anchor), anchor])).values(),
];

function addTo(map, key, value) {
  if (!map.has(key)) map.set(key, new Set());
  map.get(key).add(value);
}

function distances(starts, adjacency) {
  const result = new Map(starts.map((id) => [id, 0]));
  const queue = [...starts];
  for (let index = 0; index < queue.length; index += 1) {
    const id = queue[index];
    for (const next of adjacency.get(id) ?? []) {
      if (result.has(next)) continue;
      result.set(next, result.get(id) + 1);
      queue.push(next);
    }
  }
  return result;
}

function pointsFor(card) {
  const pills = new Map(card.provenancePills.map((pill) => [pill.id, pill]));
  const point = (id, row, extra = {}) => ({
    id: `${card.id}:${id}`,
    cardId: card.id,
    text: row.text,
    state: row.state,
    anchors: row.provenanceIds.map((pillId) => {
      const { documentId, start, end, quote } = pills.get(pillId);
      return { documentId, start, end, quote };
    }),
    requiresVerification: row.state !== 'verified_fact',
    ...extra,
  });
  return [
    point('focus', card.conflictFocus),
    ...card.criticalConditions.map((row, i) => point(`condition${i + 1}`, row)),
    ...card.copilotMoves.map((row, i) =>
      point(`move${i + 1}`, row, {
        ...(row.state === 'open_dependency' && !row.text.startsWith('Check first')
          ? { isGenericPrompt: true }
          : {}),
      }),
    ),
  ];
}

function agreementStatus(type, endpoints, anchors) {
  if (type === 'incompatible_requirements') return 'divergent_norms';
  if (type === 'contradiction') return 'contested_facts';
  if (type !== 'support' || endpoints.length !== 2) return 'undetermined';
  const [a, b] = endpoints;
  if (
    !a.party ||
    !b.party ||
    a.party === b.party ||
    a.conditions.length ||
    b.conditions.length
  )
    return 'undetermined';
  const statements = anchors.map((anchor, i) => {
    const surface = anchor.quote.normalize('NFKC').trim();
    const prefix = `${endpoints[i].speaker?.normalize('NFKC')}:`;
    return surface.startsWith(prefix)
      ? surface.slice(prefix.length).trim()
      : surface;
  });
  if (statements[0] !== statements[1]) return 'undetermined';
  return /\b(?:must|should|shall)\b/iu.test(statements[0])
    ? 'convergent_norms'
    : 'agreed_facts';
}

const topicStopWords = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'for', 'of', 'in', 'on', 'to', 'with',
  'by', 'as', 'at', 'from', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'this', 'that', 'these', 'those', 'it', 'its', 'they', 'their', 'them', 'he',
  'she', 'we', 'you', 'which', 'who', 'whom', 'whose', 'would', 'could', 'can',
  'may', 'might', 'also', 'more', 'than', 'such', 'other', 'some', 'all', 'any',
  'when', 'where', 'while', 'about', 'into', 'under', 'over', 'between', 'not',
  'no', 'do', 'does', 'did', 'has', 'have', 'had', 'if', 'unless', 'subject',
]);

const stemWord = (token) => {
  if (!/^[a-z]+$/u.test(token)) return token;
  if (token.length >= 5) {
    return token.replace(/(?:ings?|ations?|ments?|ies|ied|ed|es|s)$/u, (m) =>
      m === 'ies' || m === 'ied' ? 'y' : '',
    );
  }
  if (token.length === 4 && token.endsWith('s')) return token.slice(0, -1);
  return token;
};

const normalizedTerms = (text) =>
  (
    String(text ?? '')
      .toLowerCase()
      .normalize('NFKC')
      .match(/\p{Script=Han}|[\p{L}\p{N}]+/gu) ?? []
  )
    .filter(
      (token) =>
        !topicStopWords.has(token) &&
        (/^\p{Script=Han}$/u.test(token) || /\d/u.test(token) || token.length >= 3),
    )
    .map(stemWord);

const structuralIdSet = (text) =>
  new Set(
    (
      String(text ?? '').match(
        /\b(?:part\s+[ivx0-9]+|section\s+\d+(?:\.\d+)*|article\s+\d+(?:\.\d+)*|form\s+[a-z0-9-]+|\d+\s+cfr)\b/giu,
      ) ?? []
    ).map((m) => m.toLowerCase().replace(/\s+/gu, ' ')),
  );

const substantiveCueRe =
  /\b(?:propos(?:e[ds]?|al|als)|object(?:ed|ion|s)?|oppos(?:e[ds]?|ing)|argu(?:ed|ing|e)|call(?:ed|s|ing)?\s+for|exempt(?:ion|ing|s)?|requir(?:e[ds]?|ing|ement|ements)|mandat(?:ory|e[ds]?)|shall|must|limit(?:ed|s|ing)?|unless|subject\s+to|deadline|approv(?:al|ed|e[ds]?)|ratif(?:y|ies|ied|ication)|direct(?:ed|s)?|allow(?:ed|ing|s)?|permit(?:s|ted)?|prohibit(?:s|ed)?|exclud(?:e[ds]?|ing)|distinguish(?:es|ed)?|allocat(?:e[ds]?|ion)|reallocat(?:e[ds]?|ion)|reduc(?:e[ds]?|ing)|expand(?:s|ed)?|drop(?:ping|ped)?|keep(?:ing)?|increas(?:e[ds]?|ing)|substitut(?:e|ing)|replac(?:e[ds]?|ing)|adjust(?:ed|ment|s)?|benchmark|threshold|minimum|maximum|percent|quarterly|monthly|annual|at\s+least|beyond|within\s+\d+|section\s+\d+|article\s+\d+|part\s+[ivx0-9]+)\b/giu;
const quantitativeCueRe =
  /\b(?:\d+(?:\.\d+)?|percent|first|second|third|one-year|three\s+years|twelve\s+months|thirty\s+percent|part\s+[ivx0-9]+|section\s+\d+(?:\.\d+)*|article\s+\d+(?:\.\d+)*|form\s+[a-z0-9-]+|\d+\s+cfr)\b|\d+/iu;
const metaPreambleRe =
  /^(?:these\s+(?:are|provisions|proposals|issues|distinctions|arguments)|this\s+(?:separates|establishes|gives|shows|paper|letter)|the\s+(?:paper|letter|notice|diagram|time\s+markers|listed\s+sectors|two\s+firms|charges\s+stated|recommendation\s+and\s+publication|committee(?:'s|’s)?\s+(?:meeting|august)|incoming\s+organization)|all\s+provisions\s+in\s+this\s+brief|consequently,|arrangements\s+are\s+provisional|enforcement\s+may\s+follow|the\s+issues\s+are\s+presented|source-grounded\s+brief\s+of\b)/iu;
const finitePredicateRe =
  /(?:\b(?:is|are|was|were|be|been|being|am|shall|must|should|would|could|can|cannot|may|might|will|has|have|had|do|does|did|used|made|paid|said|held|sent|sought|kept|sets|lists|limits|asks|applies|excludes|includes|defers|assigns|defines|distinguishes|simplifies|puts|becomes|keeps|drops|allows|permits|governs|trades|proposes|requires|establishes|creates|provides|specifies|identifies|reports|rely|relies|supplies|supply|collect|help|supports?|notes?|cites?|states?|indicates?|suggests?|contends?)\b|\b[a-z]{3,}ed\b|\b[a-z]{4,}ing\b)|\p{Script=Han}/u;

function buildPropositionProfiles(propositions, passages) {
  const passageById = new Map(passages.map((p) => [p.id, p]));
  const docCount = Math.max(1, propositions.length);
  const termSets = propositions.map((prop) => new Set(normalizedTerms(prop.text)));
  const df = new Map();
  for (const terms of termSets) {
    for (const term of terms) df.set(term, (df.get(term) ?? 0) + 1);
  }
  const vecs = termSets.map((terms) => {
    const weights = new Map();
    let normSq = 0;
    for (const term of terms) {
      const idf = Math.log(1 + docCount / (1 + (df.get(term) ?? 1)));
      weights.set(term, idf);
      normSq += idf * idf;
    }
    return { weights, norm: Math.sqrt(normSq) || 1 };
  });
  const cosine = (i, j) => {
    let dot = 0;
    for (const [term, w] of vecs[i].weights) {
      const other = vecs[j].weights.get(term);
      if (other) dot += w * other;
    }
    return dot / (vecs[i].norm * vecs[j].norm);
  };
  const crossCentrality = new Map();
  const similarPeers = new Map();
  for (let i = 0; i < propositions.length; i++) {
    const docId =
      propositions[i].documentId ?? passageById.get(propositions[i].passageId)?.documentId;
    const crossSims = [];
    const peers = [];
    for (let j = 0; j < propositions.length; j++) {
      if (i === j) continue;
      const otherDocId =
        propositions[j].documentId ?? passageById.get(propositions[j].passageId)?.documentId;
      const sim = cosine(i, j);
      if (sim > 0.08 && docId !== otherDocId) crossSims.push(sim);
      if (sim >= 0.2) peers.push({ j, sim });
    }
    crossSims.sort((a, b) => b - a);
    crossCentrality.set(
      propositions[i].id,
      crossSims.slice(0, 5).reduce((sum, v) => sum + v, 0),
    );
    peers.sort((a, b) => b.sim - a.sim);
    similarPeers.set(propositions[i].id, peers.slice(0, 6));
  }
  return { df, vecs, cosine, crossCentrality, similarPeers, passageById };
}

function assignSemanticTopics(propositions, profiles, threshold = 0.16) {
  const idLists = propositions.map((prop) => structuralIdSet(prop.text));
  const centroids = [];
  const semanticTopicByPropId = new Map();
  for (let i = 0; i < propositions.length; i++) {
    const prop = propositions[i];
    let bestCluster = -1;
    let bestSim = threshold;
    for (let c = 0; c < centroids.length; c++) {
      const anchorIdx = centroids[c][0];
      const sim = profiles.cosine(i, anchorIdx);
      let sharedStructural = false;
      for (const sid of idLists[i]) {
        if (idLists[anchorIdx].has(sid)) {
          sharedStructural = true;
          break;
        }
      }
      const effectiveSim = sharedStructural && sim >= 0.08 ? Math.max(sim, threshold + 0.05) : sim;
      if (effectiveSim >= bestSim && centroids[c].length < 8) {
        bestSim = effectiveSim;
        bestCluster = c;
      }
    }
    if (bestCluster >= 0) {
      centroids[bestCluster].push(i);
      semanticTopicByPropId.set(prop.id, `semtopic:${bestCluster}`);
    } else {
      const idx = centroids.length;
      centroids.push([i]);
      semanticTopicByPropId.set(prop.id, `semtopic:${idx}`);
    }
  }
  return semanticTopicByPropId;
}

function bridgeBundleNeighbors(bundles, neighborsById, minPositionById, useGraphAdjacency = true) {
  const linkBoth = (leftId, rightId) => {
    if (leftId === rightId) return;
    if (!neighborsById.get(leftId).has(rightId))
      neighborsById.get(leftId).set(rightId, 'both');
    if (!neighborsById.get(rightId).has(leftId))
      neighborsById.get(rightId).set(leftId, 'both');
  };
  if (!useGraphAdjacency) return;
  const byTopic = new Map();
  for (const bundle of bundles) {
    for (const topicId of bundle.topicIds) addTo(byTopic, topicId, bundle);
  }
  for (const members of byTopic.values()) {
    if (members.size < 2) continue;
    const ordered = [...members].sort(
      (left, right) =>
        right.hotspot +
        0.5 * right.action -
        (left.hotspot + 0.5 * left.action) || left.id.localeCompare(right.id),
    );
    for (let i = 0; i < ordered.length; i++) {
      linkBoth(ordered[i].id, ordered[0].id);
      if (i + 1 < ordered.length) linkBoth(ordered[i].id, ordered[i + 1].id);
    }
  }
  // Compute similarity over actual evidence quote text (not Chinese boilerplate templates).
  const termSets = new Map(
    bundles.map((bundle) => [
      bundle.id,
      new Set(
        normalizedTerms(
          bundle.anchors.map(({ quote }) => quote).join(' '),
        ),
      ),
    ]),
  );
  const df = new Map();
  for (const terms of termSets.values()) {
    for (const term of terms) df.set(term, (df.get(term) ?? 0) + 1);
  }
  const sparseSim = (leftId, rightId) => {
    const leftTerms = termSets.get(leftId);
    const rightTerms = termSets.get(rightId);
    let dot = 0;
    let leftNorm = 0;
    let rightNorm = 0;
    for (const term of leftTerms) {
      const weight = 1 / df.get(term);
      leftNorm += weight;
      if (rightTerms.has(term)) dot += weight;
    }
    for (const term of rightTerms) rightNorm += 1 / df.get(term);
    return leftNorm && rightNorm ? dot / Math.sqrt(leftNorm * rightNorm) : 0;
  };
  const docSets = new Map(
    bundles.map((bundle) => [
      bundle.id,
      new Set(bundle.anchors.map(({ documentId }) => documentId)),
    ]),
  );
  for (const bundle of bundles) {
    const candidates = bundles
      .filter((other) => other.id !== bundle.id)
      .map((other) => ({
        id: other.id,
        sim: sparseSim(bundle.id, other.id),
        sameDoc: [...docSets.get(bundle.id)].some((docId) =>
          docSets.get(other.id).has(docId),
        ),
        distance: Math.abs(
          (minPositionById.get(bundle.id) ?? 0) -
            (minPositionById.get(other.id) ?? 0),
        ),
      }));
    for (const top of candidates
      .filter(({ sim }) => sim > 0.08)
      .sort((a, b) => b.sim - a.sim || a.id.localeCompare(b.id))
      .slice(0, 2)) {
      linkBoth(bundle.id, top.id);
    }
    if (neighborsById.get(bundle.id).size < 2) {
      const nearestDocPeer = candidates
        .filter(({ sameDoc }) => sameDoc)
        .sort(
          (a, b) =>
            a.distance - b.distance ||
            b.sim - a.sim ||
            a.id.localeCompare(b.id),
        )[0];
      if (nearestDocPeer) linkBoth(bundle.id, nearestDocPeer.id);
    }
  }
  // Ensure top high-salience diverse bundles are linked across documents in 1-2 hops.
  const topHubs = [...bundles]
    .sort((a, b) => b.hotspot - a.hotspot || a.id.localeCompare(b.id))
    .slice(0, Math.min(16, bundles.length));
  for (let i = 0; i + 1 < topHubs.length; i++) {
    linkBoth(topHubs[i].id, topHubs[i + 1].id);
  }
}

function selectCandidateSeeds(bundles, seedCount, directRankById) {
  if (!bundles.length || seedCount <= 0) return [];
  const chosen = [];
  const seen = new Set();
  const usedTopics = new Set();
  const usedDocs = new Set();
  const rankScore = (bundle) => {
    const rank = directRankById.get(bundle.id);
    const queryBonus = Number.isFinite(rank) ? 0.25 / (1 + rank) : 0;
    const isEdge = bundle.nodeIds.length > 1;
    // Slight seed preference for crisp, compact high-salience units alongside top edges.
    return (
      bundle.hotspot +
      0.15 * bundle.action -
      0.08 * bundle.uncertainty +
      queryBonus -
      (isEdge ? 0.04 : 0)
    );
  };
  // Diverse topic + document coverage first so graph walk starts across all major issues.
  while (chosen.length < Math.min(seedCount, bundles.length)) {
    let best = null;
    let bestUtility = -Infinity;
    for (const bundle of bundles) {
      if (seen.has(bundle.id)) continue;
      const topicPenalty = bundle.topicIds.some((t) => usedTopics.has(t)) ? 0.45 : 0;
      const docPenalty = bundle.sourceIds.every((s) => usedDocs.has(s)) ? 0.08 : 0;
      const util = rankScore(bundle) - topicPenalty - docPenalty;
      if (util > bestUtility) {
        bestUtility = util;
        best = bundle;
      }
    }
    if (!best) break;
    chosen.push(best.id);
    seen.add(best.id);
    for (const t of best.topicIds) usedTopics.add(t);
    for (const s of best.sourceIds) usedDocs.add(s);
  }
  return chosen;
}

export async function prepareDialecticalBundles(
  graph,
  {
    query,
    embed,
    rerank,
    budgets,
    seedCount = Math.max(4, Math.min((budgets?.maxCards ?? 4) * 2, 8)),
    retrievalMethod = graph?.build?.plan === 'A' ? 'ppr' : 'hybrid',
    candidateMode = 'graph_only',
    includeAmbiguous = candidateMode !== 'graph_only',
    keepEdgeEndpointStandalones = candidateMode !== 'graph_only',
    useRelationLabels = candidateMode !== 'raw_retrieval',
    useGraphAdjacency = candidateMode !== 'raw_retrieval',
    maxQuoteChars = 300,
    topicClusterThreshold = 0.14,
    includeBareSupportCards = false,
    purifyPropositions = false,
    purifyDedupThreshold = 0.22,
  },
) {
  if (
    graph?.schemaVersion !== 'dialectical-1' ||
    typeof query !== 'string' ||
    !query.trim() ||
    !Number.isSafeInteger(seedCount) ||
    seedCount < 1 ||
    ![
      'graph_plus_raw',
      'graph_only',
      'raw_retrieval',
      'graph',
    ].includes(candidateMode)
  )
    throw new Error(
      'A versioned graph, query and valid seed count are required.',
    );
  if (!validateDialecticalSnapshot(graph))
    throw new Error('The graph source projection was modified.');
  const { snapshot, documents, passages } = graph;
  const documentIndex = new Map(documents.map((doc) => [doc.id, doc]));
  const passageById = new Map(passages.map((passage) => [passage.id, passage]));
  const passageIndex = new Map();
  for (const passage of passages)
    addTo(passageIndex, passage.documentId, passage.anchor);
  const anchorAllowed = (anchor) =>
    validateDialecticalAnchor(anchor, documentIndex) &&
    [...(passageIndex.get(anchor.documentId) ?? [])].some(
      (scope) => scope.start <= anchor.start && anchor.end <= scope.end,
    );
  const eligibleStatuses = includeAmbiguous
    ? new Set(['resolved', 'ambiguous'])
    : new Set(['resolved']);
  const statusFiltered = graph.propositions.filter(({ status }) =>
    eligibleStatuses.has(status),
  );
  const purifiedProps = purifyPropositions
    ? purifyDialecticalPropositions(statusFiltered, {
        dedupThreshold: purifyDedupThreshold,
      }).kept
    : statusFiltered;
  const propositions = new Map(purifiedProps.map((row) => [row.id, row]));
  const propList = [...propositions.values()];
  const profiles = buildPropositionProfiles(propList, passages);
  const semanticTopics = assignSemanticTopics(
    propList,
    profiles,
    topicClusterThreshold,
  );
  const clusters = useRelationLabels
    ? new Map(
        graph.clusters.flatMap((row) => row.propositionIds.map((id) => [id, row])),
      )
    : new Map();
  let ranked;
  const effectiveRetrieval =
    candidateMode === 'raw_retrieval' && retrievalMethod === 'ppr'
      ? 'hybrid'
      : retrievalMethod;
  if (effectiveRetrieval === 'ppr') {
    const nodes = [...passages, ...propositions.values()];
    const [queryEmbedding, ...vectors] =
      embed && nodes.length
        ? await embed([query, ...nodes.map(({ text }) => text)])
        : [];
    const embeddingByNodeId = new Map(
      nodes.map(({ id }, i) => [id, vectors[i]]),
    );
    const found = retrieveDialecticalGraph(
      indexDialecticalGraph(graph),
      query,
      {
        queryEmbedding,
        embeddingByNodeId,
        maxSeeds: seedCount,
        maxPassages: Math.max(seedCount, budgets.maxSources),
      },
    );
    const sparseFallback = await rankHybridPassages(query, passages, {
      rerank,
      allowSparse: true,
    });
    ranked = {
      sources: found.passages,
      scoresById: sparseFallback.scoresById,
      retrieval: 'dual_seed_ppr',
    };
  } else if (effectiveRetrieval === 'hybrid') {
    ranked = await rankHybridPassages(query, passages, {
      embed,
      rerank,
      allowSparse: true,
    });
  } else throw new Error('Unknown evidence retrieval method.');
  const ranking = new Map(ranked.sources.map(({ id }, i) => [id, i]));
  const rawQueryScores = ranked.scoresById ?? new Map();
  const maxQueryScore = Math.max(1e-9, ...rawQueryScores.values(), 0);
  const starts = [...propositions.values()]
    .filter((prop) => (ranking.get(prop.passageId) ?? Infinity) < seedCount)
    .map(({ id }) => id);
  const outgoing = new Map(),
    incoming = new Map();
  const edgeDegree = new Map();
  if (useRelationLabels || useGraphAdjacency) {
    for (const edge of graph.edges) {
      edgeDegree.set(edge.from, (edgeDegree.get(edge.from) ?? 0) + 1);
      edgeDegree.set(edge.to, (edgeDegree.get(edge.to) ?? 0) + 1);
      if (useGraphAdjacency) {
        addTo(outgoing, edge.from, edge.to);
        addTo(incoming, edge.to, edge.from);
        if (
          ['contradiction', 'incompatible_requirements', 'conflict'].includes(
            edge.type,
          )
        ) {
          addTo(outgoing, edge.to, edge.from);
          addTo(incoming, edge.from, edge.to);
        }
      }
    }
  }
  const ahead = distances(starts, outgoing),
    behind = distances(starts, incoming);

  const bundles = [];
  const rejected = [];
  const directRankById = new Map();
  const minPositionById = new Map();
  const endpointSalience = (prop) => {
    const text = prop.text.trim();
    const isCjk = /\p{Script=Han}/u.test(text);
    const lengthScale = !isCjk && text.length < 45 ? 0.15 : 1;
    const substantiveScale = isSubstantiveProposition(text) ? 1 : 0.15;
    const metaScale = Math.min(
      metaPreambleRe.test(text) && !isSubstantiveProposition(text) ? 0.15 : 1,
      substantiveScale,
    );
    const predicateScale = finitePredicateRe.test(text) ? 1 : 0.2;
    const cueCount = (text.match(substantiveCueRe) ?? []).length;
    const cueDensity = Math.min(1, cueCount / 3);
    const hasQuant = quantitativeCueRe.test(text) ? 1 : 0;
    const crossNorm = Math.min(
      1,
      (profiles.crossCentrality.get(prop.id) ?? 0) / 1.2,
    );
    const qNorm = Math.min(
      1,
      (rawQueryScores.get(prop.passageId) ?? 0) / maxQueryScore,
    );
    const degNorm = useRelationLabels
      ? Math.min(1, (edgeDegree.get(prop.id) ?? 0) / 2)
      : 0;
    const val =
      predicateScale *
      metaScale *
      lengthScale *
      (0.32 * cueDensity +
        0.18 * hasQuant +
        0.24 * crossNorm +
        0.18 * qNorm +
        0.08 * degNorm);
    return { val, cueDensity, hasQuant, crossNorm, qNorm };
  };
  const add = (row, endpoints, status) => {
    if (!endpoints.length || endpoints.some((prop) => !prop)) {
      rejected.push({ id: row.id, reason: 'missing_endpoint' });
      return;
    }
    const local = endpoints.map((prop) => passageById.get(prop.passageId));
    const inPassage = (anchor, passage) =>
      anchor?.documentId === passage.documentId &&
      passage.anchor.start <= anchor.start &&
      anchor.end <= passage.anchor.end;
    const focusAnchors = endpoints.map((prop, i) =>
      prop.anchors.find((anchor) => inPassage(anchor, local[i])),
    );
    const conditionRows = [
      ...endpoints.flatMap((prop, i) =>
        prop.conditions.map((anchor) => ({
          anchor,
          appliesTo: i ? 'target' : 'source',
        })),
      ),
      ...(row.conditions ?? []),
    ];
    const conditions = [
      ...new Map(
        conditionRows.map((item) => [
          `${item.appliesTo}:${key(item.anchor)}`,
          item,
        ]),
      ).values(),
    ];
    const requiredAnchors = uniqueAnchors([
      ...endpoints.flatMap((prop) => prop.anchors),
      ...conditions.map(({ anchor }) => anchor),
      ...(row.anchors ?? []),
      ...[row.actorAnchor, row.attributedActorAnchor].filter(Boolean),
    ]);
    if (
      focusAnchors.some((anchor) => !anchor) ||
      !requiredAnchors.length ||
      !requiredAnchors.every(anchorAllowed)
    ) {
      rejected.push({ id: row.id, reason: 'invalid_or_incomplete_evidence' });
      return;
    }
    const nodeIds = endpoints.map(({ id }) => id);
    const localClusters = [
      ...new Set(nodeIds.map((id) => clusters.get(id)).filter(Boolean)),
    ];
    const topicIds = [
      ...new Set([
        ...localClusters.map(({ id }) => id),
        ...nodeIds
          .map((id) => semanticTopics.get(id))
          .filter(Boolean),
      ]),
    ];
    if (!topicIds.length) topicIds.push(`topic:${nodeIds[0]}`);
    const best = (metric) =>
      Math.max(0, ...localClusters.map((cluster) => cluster[metric] ?? 0));
    const minimumDistance = (map) => {
      const values = nodeIds
        .map((id) => map.get(id))
        .filter((value) => value !== undefined);
      return values.length ? Math.min(...values) : null;
    };
    const directRank = Math.min(
      ...endpoints.map(({ passageId }) => ranking.get(passageId) ?? Infinity),
    );
    const certainty = status === 'ready' ? 'verified_fact' : 'open_dependency';
    const actors = local.map((passage, i) => {
      if (
        i === 0 &&
        row.actor &&
        row.actorAnchor &&
        inPassage(row.actorAnchor, passage) &&
        row.actorAnchor.quote.includes(row.actor)
      )
        return { label: row.actor, anchor: row.actorAnchor };
      if (!passage.speaker || !passage.text.includes(passage.speaker))
        return null;
      // A source-prefixed speaker label can ground attribution without inventing a name span.
      return passage.text.trimStart().startsWith(`${passage.speaker}:`)
        ? { label: passage.speaker, anchor: passage.anchor }
        : null;
    });
    for (const { anchor } of actors.filter(Boolean)) {
      if (!requiredAnchors.some((required) => key(required) === key(anchor)))
        requiredAnchors.push(anchor);
    }
    const effectiveType = useRelationLabels ? row.type : 'verify';
    const ioa = agreementStatus(effectiveType, endpoints, focusAnchors);
    const moves = [
      {
        kind: 'verify',
        anchors: requiredAnchors,
        trigger: conditions[0]?.anchor,
        response: conflictTypes.has(effectiveType)
          ? 'ask_evidence'
          : 'ask_confirmation',
      },
    ];
    if (status === 'ready' && conditions.length) {
      moves.push({
        kind: 'if_then',
        baseline: focusAnchors,
        trigger: uniqueAnchors(conditions.map(({ anchor }) => anchor)),
        response: 'check_applicability',
      });
    }
    const cardId = `card:${row.id}`;
    const decisionCard = buildDecisionCard({
      snapshot,
      sources: documents,
      maxQuoteChars,
      bundle: {
        id: cardId,
        topicId: topicIds[0],
        snapshotId: snapshot.snapshotId,
        focus: { anchors: focusAnchors, actors, status: certainty, ioa },
        conditions: conditions.map((condition) => ({
          ...condition,
          status: certainty,
        })),
        moves,
      },
    });
    const displayedPoints = pointsFor(decisionCard);
    const sourceIds = [
      ...new Set(requiredAnchors.map(({ documentId }) => documentId)),
    ];
    const epSignals = endpoints.map(endpointSalience);
    const meanSalience =
      epSignals.reduce((s, x) => s + x.val, 0) / epSignals.length;
    const meanCue =
      epSignals.reduce((s, x) => s + x.cueDensity, 0) / epSignals.length;
    const meanQuant =
      epSignals.reduce((s, x) => s + x.hasQuant, 0) / epSignals.length;
    const substantivePointCount = Math.max(
      1,
      displayedPoints.filter((pt) => !pt.isGenericPrompt).length,
    );
    // Dampen bloated non-conflict multi-condition cards so crisp 1-2 point claims
    // are preferred, while preserving dialectical conflict cards with conditions.
    const compactness =
      substantivePointCount <= 2 || conflictTypes.has(effectiveType)
        ? 1
        : 1 / Math.sqrt(substantivePointCount);
    const clusterBonus = useRelationLabels
      ? (best('conflictDensity') +
          best('crossPartyMentionRate') +
          best('unresolvedDependencyRate')) /
          15 +
        (conflictTypes.has(effectiveType) ? 0.08 : 0) +
        (conditions.length ? 0.08 : 0)
      : 0;
    const readinessScale =
      status === 'ready' ? 1 : status === 'ambiguous' ? 0.92 : 0.65;
    const actionBase =
      0.32 * Number(conditions.length > 0) +
      0.22 * Number(conflictTypes.has(effectiveType)) +
      0.28 * meanCue +
      0.18 * meanQuant +
      0.12 * Number(endpoints.length === 2);
    const score = {
      hotspot: bound(
        compactness *
          (readinessScale * (0.85 * meanSalience + clusterBonus) +
            (Number.isFinite(directRank) ? 0.1 / (1 + directRank) : 0)),
      ),
      action:
        status === 'ready'
          ? bound(
              compactness * Math.max(conditions.length ? 0.75 : 0.25, actionBase),
            )
          : status === 'ambiguous'
            ? bound(0.9 * compactness * Math.max(0.25, actionBase))
            : 0.2,
      uncertainty:
        status === 'ready'
          ? Number(
              effectiveType === 'targeted_attack' && row.targetKind == null,
            ) / 2
          : status === 'ambiguous'
            ? 0.15
            : 1,
      forwardDistance: minimumDistance(ahead),
      backwardDistance: minimumDistance(behind),
    };
    directRankById.set(cardId, directRank);
    minPositionById.set(
      cardId,
      Math.min(...local.map(({ position }) => position ?? 0)),
    );
    bundles.push({
      id: cardId,
      snapshotId: snapshot.snapshotId,
      familyId: snapshot.familyId,
      asOfTurn: snapshot.asOfTurn,
      sourceIds,
      anchors: requiredAnchors,
      requiredAnchors,
      nodeIds,
      topicIds,
      status,
      mode: status === 'ready' ? 'fact' : 'verify',
      ...score,
      decisionCard,
      card: {
        text: decisionCardText(decisionCard),
        displayedPoints,
        atoms: displayedPoints
          .filter(({ state }) => state !== 'conditional_branch')
          .map(({ id, anchors }) => ({
            id,
            sourceIds: [
              ...new Set(anchors.map(({ documentId }) => documentId)),
            ],
          })),
        branches: displayedPoints
          .filter(({ state }) => state === 'conditional_branch')
          .map(({ id, anchors }) => ({
            id,
            topicId: topicIds[0],
            sourceIds: [
              ...new Set(anchors.map(({ documentId }) => documentId)),
            ],
          })),
      },
    });
  };
  const linked = new Set();
  const isDialecticalCardEdge = (edge) =>
    edge.type !== 'support' ||
    (edge.conditions?.length ?? 0) > 0 ||
    includeBareSupportCards;
  if (candidateMode !== 'raw_retrieval') {
    for (const edge of graph.edges) {
      if (!isDialecticalCardEdge(edge)) continue;
      add(
        edge,
        [propositions.get(edge.from), propositions.get(edge.to)],
        edge.status === 'resolved' ? 'ready' : 'unresolved',
      );
      linked.add(edge.from);
      linked.add(edge.to);
    }
    for (const row of graph.pairJudgments.filter(
      ({ status, invalidOutput }) => status === 'unresolved' && !invalidOutput,
    )) {
      add(
        { id: `unresolved:${row.id ?? row.pairId}`, type: 'verify' },
        [propositions.get(row.from), propositions.get(row.to)],
        'unresolved',
      );
    }
  }
  for (const prop of propositions.values()) {
    if (
      candidateMode === 'raw_retrieval' ||
      keepEdgeEndpointStandalones ||
      !linked.has(prop.id)
    ) {
      add(
        { id: prop.id, type: 'verify' },
        [prop],
        prop.status === 'resolved' ? 'ready' : 'ambiguous',
      );
    }
  }
  const byNode = new Map();
  for (const bundle of bundles)
    for (const id of bundle.nodeIds) addTo(byNode, id, bundle);
  const neighborsById = new Map(bundles.map((bundle) => [bundle.id, new Map()]));
  if (useGraphAdjacency) {
    for (const bundle of bundles) {
      const neighbors = neighborsById.get(bundle.id);
      for (const id of bundle.nodeIds) {
        for (const [direction, nodes] of [
          ['forward', outgoing.get(id)],
          ['backward', incoming.get(id)],
          ['both', [id]],
        ]) {
          for (const other of nodes ?? []) {
            for (const next of byNode.get(other) ?? []) {
              if (next === bundle) continue;
              const previous = neighbors.get(next.id);
              neighbors.set(
                next.id,
                previous && previous !== direction ? 'both' : direction,
              );
            }
          }
        }
      }
    }
    bridgeBundleNeighbors(bundles, neighborsById, minPositionById, true);
  }
  for (const bundle of bundles) {
    bundle.neighbors = [...neighborsById.get(bundle.id)].map(
      ([id, direction]) => ({
        id,
        direction,
      }),
    );
  }
  const effectiveSeedCount =
    candidateMode === 'raw_retrieval'
      ? Math.min(bundles.length, Math.max(seedCount, (budgets?.maxSources ?? 8) * 2))
      : seedCount;
  const seedIds = selectCandidateSeeds(bundles, effectiveSeedCount, directRankById);
  const control = createSubgraphControlView(
    { ...snapshot, budgets, bundles, seedIds },
    (anchor, context) =>
      context.sourceIds.includes(anchor.documentId) && anchorAllowed(anchor),
  );
  return { bundles, ...control, rejected, retrieval: ranked.retrieval };
}

export function assertAssistanceFamily(snapshot, familySplits, split) {
  if (
    !['train', 'dev', 'test'].includes(split) ||
    !Object.hasOwn(familySplits ?? {}, snapshot.familyId) ||
    familySplits[snapshot.familyId] !== split
  )
    throw new Error(
      'Snapshot family does not belong to the requested research split.',
    );
}

export function preparationReplayInput(graph, candidates, budgets) {
  return {
    diagnosticsSchema: 'preparation-diagnostics-1',
    ...graph.snapshot,
    budgets,
    sources: graph.documents,
    bundles: candidates.bundles.map(({ id, sourceIds, card }) => ({
      id,
      sourceIds,
      card,
    })),
  };
}

export async function runDialecticalAssistance({
  snapshot,
  familySplits,
  split = 'test',
  query,
  builder,
  chatbot,
  embed,
  rerank,
  budgets,
  selector = {},
  rendering = { mode: 'template' },
  selectionTopics,
  study = null,
}) {
  assertAssistanceFamily(snapshot, familySplits, split);
  const graph = await buildDialecticalGraph({ ...builder, snapshot, embed });
  const candidates = await prepareDialecticalBundles(graph, {
    query,
    embed,
    rerank,
    budgets,
  });
  const plan = selector.plan ?? (selector.weights ? 'A' : 'B');
  const selection = selector.select
    ? await selector.select(candidates.view, {
        topicIdByAlias: candidates.topicIdByAlias,
        selectionTopics,
      })
    : selectSubgraphs(candidates.view, { ...selector, plan });
  if (
    selection.snapshotId !== graph.snapshot.snapshotId ||
    selection.familyId !== graph.snapshot.familyId ||
    selection.asOfTurn !== graph.snapshot.asOfTurn
  )
    throw new Error('Selector returned a different snapshot.');
  const bundleIds = selection.bundleIds.map(
    (alias) => candidates.bundleIdByAlias[alias],
  );
  const bundleIndex = new Map(
    candidates.bundles.map((bundle) => [bundle.id, bundle]),
  );
  if (
    bundleIds.some((id) => !bundleIndex.has(id)) ||
    selection.trace.at(-1)?.action !== 'STOP' ||
    selection.bundleIds.some(
      (id) =>
        candidates.view.bundles.find((bundle) => bundle.id === id)
          ?.blockedReasons.length,
    )
  ) {
    throw new Error('Selector returned an unverified action or omitted STOP.');
  }
  const prep = preparationReplayInput(graph, candidates, budgets);
  scorePreparationSet(prep, null, bundleIds);
  const cards = bundleIds.map((id) => bundleIndex.get(id).decisionCard);
  const briefFor = (cards) =>
    buildDecisionBrief({
      snapshot: graph.snapshot,
      cards,
      maxCards: budgets.maxCards,
      maxTextBytes: budgets.maxBriefBytes,
    });
  let brief = briefFor(cards);
  let wordingStatus = 'template';
  let wordingDetails = {
    independentReviewModel: false,
    independentReviewAdapter: false,
    synthesizedCardCount: 0,
    fallbackCardIds: [],
  };
  if (brief.omittedCards)
    throw new Error('Selected brief exceeds its display budget.');
  if (rendering.mode === 'synthesis') {
    const {
      cards: rewritten,
      status,
      ...details
    } = await synthesizeDecisionCards({
      ...rendering,
      snapshot: graph.snapshot,
      sources: graph.documents,
      cards,
      maxBriefBytes: budgets.maxBriefBytes,
    });
    wordingStatus = status;
    wordingDetails = details;
    brief = briefFor(rewritten);
    if (brief.omittedCards)
      throw new Error('Synthesis returned an oversized selected brief.');
  } else if (rendering.mode !== undefined && rendering.mode !== 'template') {
    throw new Error('Unknown decision card rendering mode.');
  }
  const content = renderDecisionBrief(brief, { format: 'text' });
  const rendered = {
    mode: assistanceMode,
    status: 'completed',
    content,
    points: brief.cards.flatMap(pointsFor),
    wordingStatus,
    ...wordingDetails,
    brief,
    snapshotId: graph.snapshot.snapshotId,
    sourceDigest: graph.snapshot.sourceSha256,
  };
  const controls = await runNegotiationChatbotComparison({
    ...chatbot,
    sealed: graph,
    query,
    embed,
    rerank,
    armBudgets: Object.fromEntries(
      Object.entries(chatbot?.armBudgets ?? {}).map(([mode, budget]) => [
        mode,
        { ...budget, maxDisplayBytes: budgets.maxBriefBytes },
      ]),
    ),
    budgets: { ...chatbot?.budgets, maxDisplayBytes: budgets.maxBriefBytes },
  });
  const arms = Object.fromEntries(
    [rendered, ...controls].map((arm) => [arm.mode, arm]),
  );
  return {
    schemaVersion: 'dialectical-assistance-1',
    graph,
    prep,
    bundleIds,
    selection,
    candidateRejections: candidates.rejected,
    arms,
    ...(study
      ? {
          study: {
            ...study,
            familyId: graph.snapshot.familyId,
            documents: graph.documents,
            passages: graph.passages,
            arms,
          },
        }
      : {}),
  };
}

export function evaluateDialecticalAssistance(run, reference) {
  if (
    reference &&
    (reference.snapshotId !== run.graph.snapshot.snapshotId ||
      reference.caseId !== run.graph.snapshot.caseId ||
      reference.familyId !== run.graph.snapshot.familyId ||
      reference.sourceSha256 !== run.graph.snapshot.sourceSha256)
  ) {
    throw new Error(
      'Comparison reference does not belong to the frozen role-and-time snapshot.',
    );
  }
  return Object.fromEntries(
    Object.entries(run.arms).map(([mode, arm]) => [
      mode,
      {
        status: arm.status,
        ...scorePreparationDiagnostics({
          points: arm.points,
          content: arm.content,
          sources: run.graph.documents,
          reference: reference
            ? { ...reference.arms?.[mode], hotspots: reference.hotspots }
            : null,
        }),
      },
    ]),
  );
}
