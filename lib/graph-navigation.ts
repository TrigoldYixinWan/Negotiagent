import type {
  DocumentChunk,
  EvidenceNode,
  MappingGraph,
} from './negotiation-graph';

export function locateEvidence(
  graph: MappingGraph,
  chunks: DocumentChunk[],
  evidence: EvidenceNode,
) {
  const document = graph.documents.find((d) => d.id === evidence.documentId);
  const chunk = chunks.find(
    (c) => c.id === evidence.chunkId && c.documentId === evidence.documentId,
  );
  const verified = Boolean(
    document &&
    chunk &&
    Number.isSafeInteger(evidence.start) &&
    Number.isSafeInteger(evidence.end) &&
    evidence.start >= 0 &&
    evidence.end > evidence.start &&
    evidence.end <= chunk.text.length &&
    chunk.text.slice(evidence.start, evidence.end) === evidence.quote,
  );
  return { document, chunk, verified };
}

export function topicPreparationSummary(
  graph: MappingGraph,
  topicId: string,
  chunks: DocumentChunk[],
) {
  const argumentsList = graph.arguments.filter((a) =>
    a.topicIds.includes(topicId),
  );
  const missingEvidence = argumentsList.filter(
    (a) =>
      !graph.evidence.some(
        (e) =>
          e.targetArgumentId === a.id &&
          a.evidenceIds.includes(e.id) &&
          e.relation !== 'context' &&
          locateEvidence(graph, chunks, e).verified,
      ),
  ).length;
  return { arguments: argumentsList.length, missingEvidence };
}

// A display-only extract: never paraphrase or replace the stored evidence.
export function evidenceExcerpt(quote: string, query: string, limit = 600) {
  const terms = new Set(query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);
  for (const word of [
    'the',
    'and',
    'with',
    'from',
    'that',
    'this',
    'for',
    'into',
    'internal',
    'should',
    'their',
    'have',
  ])
    terms.delete(word);
  const paragraphs = [...quote.matchAll(/[^\r\n]+/g)];
  const spans = paragraphs.flatMap((paragraph) => {
    if (paragraph[0].length <= limit)
      return [{ start: paragraph.index, text: paragraph[0] }];
    return [...paragraph[0].matchAll(/[^.!?。！？]+(?:[.!?。！？]+|$)/gu)].map(
      (sentence) => ({
        start: paragraph.index + sentence.index,
        text: sentence[0],
      }),
    );
  });
  const ranked = spans
    .map((span) => {
      const words = new Set(
        span.text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [],
      );
      return {
        ...span,
        score: [...terms].filter((term) => words.has(term)).length,
      };
    })
    .sort((a, b) => b.score - a.score || a.start - b.start);
  const chosen =
    quote.length <= limit
      ? { start: 0, text: quote }
      : (ranked[0] ?? { start: 0, text: quote });
  const start =
    chosen.start + chosen.text.length - chosen.text.trimStart().length;
  let end = Math.min(
    chosen.start + chosen.text.trimEnd().length,
    start + limit,
  );
  if (end < chosen.start + chosen.text.trimEnd().length) {
    const boundary = quote.lastIndexOf(' ', end);
    if (boundary > start + limit / 2) end = boundary;
  }
  const text = quote.slice(start, end);
  return {
    text,
    leadingEllipsis: start > 0,
    trailingEllipsis: end < quote.trimEnd().length,
  };
}
