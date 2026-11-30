function rawTerms(text) {
  return new Set(
    text
      .normalize('NFKC')
      .toLowerCase()
      .match(/\p{Script=Han}|[\p{L}\p{N}]+/gu) ?? [],
  );
}

function documentKey({ id, doc_id: docId }) {
  const namespace = id.match(/^([^:]+):[^:]+:[^:]+$/u)?.[1];
  const document = typeof docId === 'string' && docId ? docId : namespace;
  return document ? 'document:' + document : 'isolated:' + id;
}

function localCandidates(document, position, limit) {
  const result = [];
  for (
    let distance = 1;
    result.length < limit &&
    (position - distance >= 0 || position + distance < document.length);
    distance++
  ) {
    if (position - distance >= 0) result.push(document[position - distance]);
    if (result.length < limit && position + distance < document.length)
      result.push(document[position + distance]);
  }
  return result;
}

function remoteCandidates(unit, locals, postings, limit) {
  if (!limit) return [];
  const excluded = new Set([unit.id, ...locals]);
  const scores = new Map();
  for (const term of unit.terms) {
    const posting = postings.get(term);
    const weight = 1 / posting.length;
    for (const id of posting) {
      if (!excluded.has(id)) scores.set(id, (scores.get(id) ?? 0) + weight);
    }
  }
  return Array.from(scores)
    .sort(
      ([left, leftScore], [right, rightScore]) =>
        rightScore - leftScore || (left < right ? -1 : Number(left > right)),
    )
    .slice(0, limit)
    .map(([id]) => id);
}

const bytes = (batch) => Buffer.byteLength(JSON.stringify(batch));

function addItem(batch, item, sourceById) {
  const seen = new Set(batch.sources.map(({ id }) => id));
  const sources = [...batch.sources];
  for (const id of [item.sourceId, ...item.candidateIds]) {
    if (!seen.has(id)) {
      seen.add(id);
      sources.push(sourceById.get(id));
    }
  }
  return { items: [...batch.items, item], sources };
}

/**
 * Plan from raw source units in input order. Local candidates alternate by
 * distance within a document. The second list ranks distinct shared terms
 * by inverse source-unit frequency, without using graph annotations.
 * The unit limit counts focal items; all raw sources share the byte limit.
 */
export function planArgumentBatches(
  graph,
  {
    maxLocal = 2,
    maxRemote = 2,
    maxUnitsPerBatch = 8,
    maxInputBytes = 10_000,
  } = {},
) {
  if (!Array.isArray(graph?.sentences))
    throw new Error('A graph with a sentences array is required.');
  if (
    ![maxLocal, maxRemote, maxUnitsPerBatch, maxInputBytes].every(
      Number.isSafeInteger,
    ) ||
    maxLocal < 0 ||
    maxRemote < 0 ||
    maxUnitsPerBatch < 1 ||
    maxInputBytes < 1
  )
    throw new Error(
      'Candidate limits must be nonnegative and batch limits positive.',
    );

  const sourceById = new Map();
  const documents = new Map();
  const postings = new Map();
  const units = [];
  const empty = { items: [], sources: [] };
  for (const sentence of graph.sentences) {
    if (
      typeof sentence?.id !== 'string' ||
      !sentence.id.trim() ||
      typeof sentence.text !== 'string' ||
      sourceById.has(sentence.id)
    ) {
      throw new Error(
        'Each source unit needs a unique nonempty ID and exact text.',
      );
    }
    const { id, text } = sentence;
    sourceById.set(id, { id, text });
    if (
      bytes(addItem(empty, { sourceId: id, candidateIds: [] }, sourceById)) >
      maxInputBytes
    )
      throw new Error('Source unit cannot fit maxInputBytes: ' + id);
    const key = documentKey(sentence);
    if (!documents.has(key)) documents.set(key, []);
    const document = documents.get(key);
    const terms = rawTerms(text);
    units.push({ id, document, position: document.length, terms });
    document.push(id);
    for (const term of terms) {
      if (!postings.has(term)) postings.set(term, []);
      postings.get(term).push(id);
    }
  }

  const batches = [];
  let current = empty;
  for (const unit of units) {
    const locals = localCandidates(unit.document, unit.position, maxLocal);
    const candidates = [
      ...locals,
      ...remoteCandidates(unit, locals, postings, maxRemote),
    ];
    let item = { sourceId: unit.id, candidateIds: [] };
    for (const id of candidates) {
      const addition = {
        sourceId: unit.id,
        candidateIds: [...item.candidateIds, id],
      };
      if (bytes(addItem(empty, addition, sourceById)) <= maxInputBytes)
        item = addition;
    }
    const next = addItem(current, item, sourceById);
    if (next.items.length <= maxUnitsPerBatch && bytes(next) <= maxInputBytes) {
      current = next;
    } else {
      batches.push(current);
      current = addItem(empty, item, sourceById);
    }
  }
  if (current.items.length) batches.push(current);
  return batches;
}

function normalizedVector(vector, dimension) {
  if (
    !Array.isArray(vector) ||
    !vector.length ||
    vector.length !== dimension ||
    !vector.every(Number.isFinite)
  ) {
    throw new Error(
      'Embedding adapter must return equal-length finite vectors.',
    );
  }
  const norm = Math.hypot(...vector);
  return norm > 0 ? vector.map((value) => value / norm) : vector;
}

function sparseCosine(left, right, frequency) {
  let shared = 0;
  for (const term of left.terms) {
    if (right.terms.has(term)) shared += 1 / frequency.get(term);
  }
  return left.norm && right.norm ? shared / (left.norm * right.norm) : 0;
}

function candidateIdsByReply(passages, depth) {
  const byId = new Map(passages.map((passage) => [passage.id, passage]));
  const neighbors = new Map(passages.map(({ id }) => [id, new Set()]));
  for (const passage of passages) {
    let replyTo = passage.replyTo;
    const visited = new Set([passage.id]);
    for (let hop = 0; replyTo && hop < depth; hop++) {
      if (!byId.has(replyTo) || visited.has(replyTo)) break;
      visited.add(replyTo);
      neighbors.get(passage.id).add(replyTo);
      neighbors.get(replyTo).add(passage.id);
      replyTo = byId.get(replyTo).replyTo;
    }
  }
  return neighbors;
}

function boundedTopicClusters(count, similarity, threshold, maxClusterSize) {
  const clusters = [];
  const capacitySplits = new Set();
  for (let index = 0; index < count; index++) {
    let bestCluster;
    let bestScore = -1;
    let bestFullCluster;
    let bestFullScore = -1;
    for (const cluster of clusters) {
      const full = cluster.length === maxClusterSize;
      const incumbent = full ? bestFullScore : bestScore;
      let score = 1;
      for (const member of cluster) {
        score = Math.min(score, similarity(member, index));
        if (score < threshold || score <= incumbent) break;
      }
      if (score < threshold || score <= incumbent) continue;
      if (full) {
        bestFullCluster = cluster;
        bestFullScore = score;
      } else {
        bestCluster = cluster;
        bestScore = score;
      }
    }
    const assigned = bestCluster ?? [index];
    if (bestCluster) assigned.push(index);
    else clusters.push(assigned);

    // Both pieces are affected only when the full cluster would have won admission.
    if (
      bestFullCluster &&
      (bestFullScore > bestScore ||
        (bestFullScore === bestScore && bestFullCluster[0] < assigned[0]))
    ) {
      capacitySplits.add(bestFullCluster);
      capacitySplits.add(assigned);
    }
  }
  return { clusters, capacitySplits };
}

const pairStopWords = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'for', 'of', 'in', 'on', 'to', 'with',
  'by', 'as', 'at', 'from', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'this', 'that', 'these', 'those', 'it', 'its', 'they', 'their', 'them', 'he',
  'she', 'we', 'you', 'which', 'who', 'whom', 'whose', 'would', 'could', 'can',
  'may', 'might', 'also', 'more', 'than', 'such', 'other', 'some', 'all', 'any',
  'when', 'where', 'while', 'about', 'into', 'under', 'over', 'between', 'not',
  'no', 'do', 'does', 'did', 'has', 'have', 'had', 'if', 'unless', 'subject',
]);

function substantiveTerms(text) {
  const tokens =
    text
      .normalize('NFKC')
      .toLowerCase()
      .match(/\p{Script=Han}|[\p{L}\p{N}]+/gu) ?? [];
  return new Set(
    tokens.filter(
      (token) =>
        (/^\p{Script=Han}$/u.test(token) || token.length >= 3) &&
        !pairStopWords.has(token),
    ),
  );
}

function structuralIdentifiers(text) {
  const matches =
    text.match(
      /\b(?:part\s+[ivx0-9]+|section\s+\d+(?:\.\d+)*|article\s+\d+(?:\.\d+)*|form\s+[a-z0-9-]+|25\s+cfr(?:\s+part\s+\d+)?|tsca|cdr|onrr)\b/giu,
    ) ?? [];
  return new Set(
    matches.map((item) => item.toLowerCase().replace(/\s+/gu, ' ')),
  );
}

/** Create bounded topic jobs and retain explicit reply-chain pairs in Plan A. */
export function planDialecticalPairs(
  propositions,
  passages,
  {
    plan = 'A',
    embeddings,
    minTopicSimilarity = 0.5,
    denseWeight = 0.6,
    localRadius = 6,
    denseTop = 5,
    replyDepth = 3,
    maxClusterSize = 32,
    maxPlannedPairs = 25_000,
    includeAmbiguous = false,
    crossDocumentTop = 0,
  } = {},
) {
  if (
    !['A', 'B'].includes(plan) ||
    ![minTopicSimilarity, denseWeight].every(
      (value) => value >= 0 && value <= 1,
    ) ||
    !Number.isSafeInteger(maxClusterSize) ||
    maxClusterSize < 1 ||
    ![localRadius, denseTop, crossDocumentTop, replyDepth, maxPlannedPairs].every(
      (value) => Number.isSafeInteger(value) && value >= 0,
    )
  ) {
    throw new Error('Invalid dialectical candidate configuration.');
  }
  const active = propositions.filter(({ status }) =>
    status === 'resolved' || (includeAmbiguous && status === 'ambiguous'),
  );
  if (
    (plan === 'A' && active.length > 1 && !embeddings) ||
    (embeddings !== undefined &&
      (!Array.isArray(embeddings) || embeddings.length !== active.length))
  ) {
    throw new Error('Plan A needs an embedding per resolved proposition.');
  }
  const dimension = embeddings?.[0]?.length;
  const vectors = embeddings?.map((vector) =>
    normalizedVector(vector, dimension),
  );
  const passageById = new Map(passages.map((passage) => [passage.id, passage]));
  const frequency = new Map();
  const rareFrequency = new Map();
  const records = active.map(({ id, passageId, text }) => {
    const passage = passageById.get(passageId);
    if (!passage)
      throw new Error('Resolved proposition is outside its scoped passages.');
    const terms = rawTerms(text);
    const substantive = substantiveTerms(text);
    const identifiers = structuralIdentifiers(text);
    for (const term of terms)
      frequency.set(term, (frequency.get(term) ?? 0) + 1);
    for (const term of substantive)
      rareFrequency.set(term, (rareFrequency.get(term) ?? 0) + 1);
    return { id, passage, terms, substantive, identifiers };
  });
  for (const record of records) {
    record.norm = Math.sqrt(
      [...record.terms].reduce(
        (total, term) => total + 1 / frequency.get(term),
        0,
      ),
    );
    record.rareNorm = Math.sqrt(
      [...record.substantive].reduce(
        (total, term) => total + 1 / rareFrequency.get(term),
        0,
      ),
    );
  }

  function denseSimilarity(left, right) {
    return Math.max(
      0,
      Math.min(
        1,
        vectors[left].reduce(
          (total, value, dimension) =>
            total + value * vectors[right][dimension],
          0,
        ),
      ),
    );
  }
  const sparseSimilarity = (left, right) =>
    sparseCosine(records[left], records[right], frequency);
  const crossDocumentSimilarity = (left, right) => {
    const a = records[left];
    const b = records[right];
    let shared = 0;
    for (const term of a.substantive) {
      if (b.substantive.has(term)) shared += 1 / rareFrequency.get(term);
    }
    const base =
      a.rareNorm && b.rareNorm ? shared / (a.rareNorm * b.rareNorm) : 0;
    let sharedIdentifiers = 0;
    for (const identifier of a.identifiers) {
      if (b.identifiers.has(identifier)) sharedIdentifiers += 1;
    }
    return sharedIdentifiers > 0
      ? Math.min(1, base + 0.35 * Math.min(2, sharedIdentifiers))
      : base;
  };
  const topicSimilarity = (left, right) =>
    vectors
      ? denseWeight * denseSimilarity(left, right) +
        (1 - denseWeight) * sparseSimilarity(left, right)
      : sparseSimilarity(left, right);
  const { clusters: clusterMembers, capacitySplits } = boundedTopicClusters(
    records.length,
    topicSimilarity,
    minTopicSimilarity,
    maxClusterSize,
  );
  const neighbors = candidateIdsByReply(
    passages,
    plan === 'A' ? Math.max(1, replyDepth) : replyDepth,
  );
  const pairByKey = new Map();
  function addPair(left, right, requiredReply = false, channel = null) {
    const a = Math.min(left, right);
    const b = Math.max(left, right);
    const key = `${a}:${b}`;
    if (pairByKey.has(key)) return false;
    if (pairByKey.size >= maxPlannedPairs) {
      if (channel && !requiredReply) return false;
      throw new Error(
        requiredReply
          ? 'Required authorized reply-chain pairs exceed maxPlannedPairs.'
          : 'Candidate pair limit exceeded. Configure topic similarity or pair budget.',
      );
    }
    pairByKey.set(key, {
      id: `pair:${key}`,
      from: records[a].id,
      to: records[b].id,
      ...(channel ? { channel } : {}),
    });
    return true;
  }
  let candidateBudget;
  if (plan === 'A') {
    const byPassage = new Map(passages.map(({ id }) => [id, []]));
    records.forEach(({ passage }, index) =>
      byPassage.get(passage.id).push(index),
    );
    for (const [passageId, replyNeighbors] of neighbors) {
      for (const parentId of replyNeighbors) {
        for (const left of byPassage.get(passageId)) {
          for (const right of byPassage.get(parentId)) {
            if (left < right) addPair(left, right, true);
          }
        }
      }
    }
    const requiredReplyPairs = pairByKey.size;
    const capacity = maxPlannedPairs - requiredReplyPairs;
    const topicPairs = [];
    for (const members of clusterMembers) {
      for (let i = 0; i < members.length; i++) {
        const left = members[i];
        for (const right of members.slice(i + 1)) {
          if (!pairByKey.has(`${left}:${right}`))
            topicPairs.push({ left, right });
        }
      }
    }
    if (topicPairs.length > capacity) {
      for (const pair of topicPairs)
        pair.score = topicSimilarity(pair.left, pair.right);
      topicPairs.sort(
        (a, b) => b.score - a.score || a.left - b.left || a.right - b.right,
      );
    }
    for (const { left, right } of topicPairs.slice(0, capacity))
      addPair(left, right);
    candidateBudget = {
      maxPlannedPairs,
      maxClusterSize,
      splitDueToClusterCap: capacitySplits.size > 0,
      requiredReplyPairs,
      omittedTopicPairs: Math.max(0, topicPairs.length - capacity),
    };
  } else {
    const ranked = records.map(() => []);
    const crossRanked = records.map(() => []);
    function keepRanked(bucket, from, to, score) {
      if (score <= 0) return;
      const list = bucket[from];
      list.push({ to, score });
      list.sort(
        (left, right) => right.score - left.score || left.to - right.to,
      );
      const limit = bucket === crossRanked ? crossDocumentTop : denseTop;
      if (list.length > limit) list.pop();
    }
    const localReplyPairs = [];
    for (let left = 0; left < records.length; left++) {
      for (let right = left + 1; right < records.length; right++) {
        const a = records[left];
        const b = records[right];
        if (neighbors.get(a.passage.id).has(b.passage.id)) {
          addPair(left, right, false, null);
        } else if (
          a.passage.documentId === b.passage.documentId &&
          Math.abs(a.passage.position - b.passage.position) <= localRadius
        ) {
          localReplyPairs.push([left, right]);
        }
        if (denseTop > 0) {
          const score = vectors
            ? denseSimilarity(left, right)
            : sparseSimilarity(left, right);
          keepRanked(ranked, left, right, score);
          keepRanked(ranked, right, left, score);
        }
        if (crossDocumentTop > 0 && a.passage.documentId !== b.passage.documentId) {
          const score = crossDocumentSimilarity(left, right);
          if (score > 0.12) {
            keepRanked(crossRanked, left, right, score);
            keepRanked(crossRanked, right, left, score);
          }
        }
      }
    }
    for (const [left, right] of localReplyPairs) {
      addPair(left, right, false, crossDocumentTop > 0 ? 'local' : null);
    }
    const densePairs = [];
    ranked.forEach((list, from) => {
      for (const { to, score } of list)
        densePairs.push({ from, to, score });
    });
    densePairs.sort(
      (a, b) => b.score - a.score || a.from - b.from || a.to - b.to,
    );
    const crossPairs = [];
    crossRanked.forEach((list, from) => {
      for (const { to, score } of list)
        crossPairs.push({ from, to, score });
    });
    crossPairs.sort(
      (a, b) => b.score - a.score || a.from - b.from || a.to - b.to,
    );
    if (crossDocumentTop > 0) {
      // Interleave cross-document and top-k term-neighbor channels within pair budget.
      let di = 0;
      let ci = 0;
      while (
        pairByKey.size < maxPlannedPairs &&
        (di < densePairs.length || ci < crossPairs.length)
      ) {
        if (ci < crossPairs.length) {
          const { from, to } = crossPairs[ci++];
          addPair(from, to, false, 'cross_document');
        }
        if (di < densePairs.length && pairByKey.size < maxPlannedPairs) {
          const { from, to } = densePairs[di++];
          addPair(from, to, false, 'neighbor');
        }
      }
      candidateBudget = {
        maxPlannedPairs,
        plannedPairs: pairByKey.size,
        localPairs: localReplyPairs.length,
        neighborPairs: densePairs.length,
        crossDocumentPairs: crossPairs.length,
      };
    } else {
      ranked.forEach((list, from) => {
        for (const { to } of list) addPair(from, to);
      });
    }
  }
  return {
    candidatePairs: [...pairByKey.values()].map(({ id, from, to }) => ({
      id,
      from,
      to,
    })),
    clusters: clusterMembers.map((members, index) => ({
      id: `topic:${index}`,
      propositionIds: members.map((member) => records[member].id),
      splitDueToClusterCap: capacitySplits.has(members),
    })),
    retrievalMode: vectors ? 'hybrid' : 'sparse',
    ...(candidateBudget ? { candidateBudget } : {}),
  };
}
