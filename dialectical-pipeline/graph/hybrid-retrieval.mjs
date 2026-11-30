const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
const stopWords = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'for', 'of', 'in', 'on', 'to', 'with',
  'by', 'as', 'at', 'from', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'this', 'that', 'these', 'those', 'it', 'its', 'they', 'their', 'them', 'he',
  'she', 'we', 'you', 'which', 'who', 'whom', 'whose', 'would', 'could', 'can',
  'may', 'might', 'also', 'not', 'no', 'if', 'prepare', 'using', 'provided',
  'documents', 'document', 'focus', 'issues', 'issue', 'negotiation',
]);
const tokens = (text) =>
  [...segmenter.segment(String(text ?? '').normalize('NFKC').toLowerCase())]
    .filter((unit) => unit.isWordLike)
    .map(({ segment }) => segment)
    .filter(
      (token) =>
        !stopWords.has(token) &&
        (/\p{Script=Han}/u.test(token) || /\d/u.test(token) || token.length >= 2),
    );
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function weightedQueryTerms(query) {
  const weights = new Map();
  const lines = String(query ?? '').split(/\r?\n/u);
  for (const line of lines) {
    const lineWeight = /^\s*[-*•]\s+/u.test(line) ? 1.5 : 1.0;
    for (const term of new Set(tokens(line))) {
      weights.set(term, Math.max(weights.get(term) ?? 0, lineWeight));
    }
  }
  if (!weights.size) {
    for (const term of [...segmenter.segment(String(query ?? '').normalize('NFKC').toLowerCase())]
      .filter((u) => u.isWordLike)
      .map((u) => u.segment)) {
      weights.set(term, 1.0);
    }
  }
  return weights;
}

function sparsePassages(query, sources) {
  const termWeights = weightedQueryTerms(query);
  const terms = [...termWeights.keys()];
  const docs = sources.map(({ text }) => tokens(text));
  const frequencies = new Map(
    terms.map((term) => [
      term,
      docs.filter((doc) => doc.includes(term)).length,
    ]),
  );
  const avgLength =
    docs.reduce((sum, doc) => sum + doc.length, 0) / (docs.length || 1) || 1;
  return docs.map((doc) => {
    const effectiveLength = Math.max(doc.length, 0.5 * avgLength);
    return terms.reduce((score, term) => {
      const tf = doc.filter((word) => word === term).length;
      if (!tf) return score;
      const df = frequencies.get(term);
      return (
        score +
        (termWeights.get(term) *
          Math.log(1 + (docs.length - df + 0.5) / (df + 0.5)) *
          (2.2 * tf)) /
          (tf + 1.2 * (0.25 + (0.75 * effectiveLength) / avgLength))
      );
    }, 0);
  });
}

function cosine(left, right) {
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let i = 0; i < left.length; i += 1) {
    dot += left[i] * right[i];
    leftNorm += left[i] ** 2;
    rightNorm += right[i] ** 2;
  }
  return leftNorm && rightNorm ? dot / Math.sqrt(leftNorm * rightNorm) : 0;
}

export async function rankHybridPassages(
  query,
  sources,
  { embed, rerank, allowSparse = false, shortlistSize = 40 } = {},
) {
  if (!sources.length) return { sources: [], retrieval: 'empty' };
  if (!embed && !allowSparse)
    throw new Error('Hybrid retrieval requires a frozen embedding adapter.');
  if (!Number.isSafeInteger(shortlistSize) || shortlistSize < 1)
    throw new Error('Invalid reranking shortlist size.');
  const sparse = sparsePassages(query, sources);
  const ranks = (scores) => {
    const sorted = sources
      .map((source, i) => ({ id: source.id, i, score: scores[i] }))
      .sort((a, b) => b.score - a.score || compare(a.id, b.id));
    return new Map(sorted.map(({ i }, rank) => [i, rank]));
  };
  const sparseRank = ranks(sparse);
  let denseRank;
  if (embed) {
    const [queryVector, ...vectors] = await embed([
      query,
      ...sources.map(({ text }) => text),
    ]);
    const width = queryVector?.length;
    if (
      !width ||
      vectors.length !== sources.length ||
      ![queryVector, ...vectors].every(
        (v) =>
          Array.isArray(v) && v.length === width && v.every(Number.isFinite),
      )
    ) {
      throw new Error('Invalid frozen embedding response.');
    }
    denseRank = ranks(vectors.map((v) => cosine(queryVector, v)));
  }
  const candidates = sources
    .map((source, i) => ({
      source,
      sparseScore: sparse[i],
      score:
        1 / (61 + sparseRank.get(i)) +
        (denseRank ? 1 / (61 + denseRank.get(i)) : 0),
    }))
    .sort((a, b) => b.score - a.score || compare(a.source.id, b.source.id))
    .slice(0, shortlistSize);
  const queryTerms = new Set(tokens(query));
  const overlapCount = (source) =>
    new Set(tokens(source.text).filter((term) => queryTerms.has(term))).size;
  const ordered = rerank
    ? await (async () => {
        const reranked = await rerank(
          query,
          candidates.map(({ source }) => source),
        );
        if (
          !Array.isArray(reranked) ||
          reranked.length !== candidates.length ||
          !reranked.every(Number.isFinite)
        ) {
          throw new Error('Invalid reranking scores.');
        }
        return candidates
          .map((row, i) => ({ ...row, rerank: reranked[i] }))
          .sort(
            (a, b) =>
              b.rerank - a.rerank ||
              b.score - a.score ||
              compare(a.source.id, b.source.id),
          );
      })()
    : candidates
        .map((row) => ({ ...row, rerank: row.score }))
        .sort(
          (a, b) =>
            b.score - a.score ||
            overlapCount(b.source) - overlapCount(a.source) ||
            compare(a.source.id, b.source.id),
        );
  return {
    sources: ordered.map(({ source }) => source),
    scoresById: new Map(
      sources.map((source, i) => [source.id, sparse[i]]),
    ),
    retrieval: denseRank ? 'hybrid' : 'sparse_fallback',
  };
}
