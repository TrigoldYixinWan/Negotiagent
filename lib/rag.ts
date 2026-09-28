export type RagSource = {
  documentId: string;
  documentName: string;
  position: number;
  content: string;
  visibility: 'public' | 'only_me';
  score: number;
};

export function chunkText(text: string, targetSize = 900, overlap = 140) {
  const cleaned = text
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!cleaned) return [];

  const chunks: string[] = [];
  let start = 0;
  while (start < cleaned.length) {
    let end = Math.min(cleaned.length, start + targetSize);
    if (end < cleaned.length) {
      const boundary = Math.max(
        cleaned.lastIndexOf('\n', end),
        cleaned.lastIndexOf('。', end),
        cleaned.lastIndexOf('；', end),
      );
      if (boundary > start + targetSize * 0.55) end = boundary + 1;
    }
    chunks.push(cleaned.slice(start, end).trim());
    if (end === cleaned.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks.filter(Boolean);
}

function queryTokens(query: string) {
  const normalized = query.toLowerCase().replace(/\s+/g, ' ').trim();
  const tokens = new Set<string>();
  for (const word of normalized.match(/[a-z0-9.%]+|[\u3400-\u9fff]+/g) ?? []) {
    if (/^[\u3400-\u9fff]+$/.test(word)) {
      if (word.length === 1) tokens.add(word);
      for (let index = 0; index < word.length - 1; index += 1) {
        tokens.add(word.slice(index, index + 2));
      }
    } else if (word.length > 1) {
      tokens.add(word);
    }
  }
  return [...tokens].slice(0, 40);
}

export function rankChunks(
  query: string,
  rows: Omit<RagSource, 'score'>[],
  limit = 5,
) {
  const tokens = queryTokens(query);
  return rows
    .map((row) => {
      const haystack = row.content.toLowerCase();
      let hits = 0;
      for (const token of tokens) {
        if (haystack.includes(token)) hits += token.length > 1 ? 2 : 1;
      }
      const phraseBoost = haystack.includes(query.toLowerCase().trim()) ? 8 : 0;
      const density = Math.min(3, (hits * 500) / Math.max(row.content.length, 1));
      return { ...row, score: Number((hits + phraseBoost + density).toFixed(2)) };
    })
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
