import type { DocumentVisibility, RagSource } from './document-types';
import { rankChunks } from './rag';

type DocumentRow = {
  id: string;
  name: string;
  visibility: DocumentVisibility;
  extractedText: string;
  updatedAt: number;
};

type ChunkRow = {
  documentId: string;
  documentName: string;
  visibility: DocumentVisibility;
  position: number;
  content: string;
};

export type BulkContextResult = {
  context: string;
  documentCount: number;
  totalEnabledDocuments: number;
  truncatedDocuments: number;
  manifest: Array<{
    id: string;
    name: string;
    visibility: DocumentVisibility;
    updatedAt: number;
    sourceCharacters: number;
    includedCharacters: number;
  }>;
};

export function queryNeedsSourceRetrieval(query: string) {
  return /\b(source|sources|cite|citation|quote|quoted|exact|original|document|evidence|where in|passage|page)\b/i.test(
    query,
  );
}

export async function loadBulkDocumentContext(db: D1Database) {
  const [countRow, result] = await Promise.all([
    db
      .prepare('SELECT COUNT(*) AS count FROM documents WHERE enabled = 1')
      .first<{ count: number }>(),
    db
      .prepare(
        `SELECT id, name, visibility, extracted_text AS extractedText,
         updated_at AS updatedAt
         FROM documents WHERE enabled = 1
         ORDER BY updated_at DESC, id ASC LIMIT 50`,
      )
      .all<DocumentRow>(),
  ]);
  const documents = result.results;
  const totalBudget = 90_000;
  const perDocumentBudget = documents.length
    ? Math.max(1_200, Math.min(14_000, Math.floor(totalBudget / documents.length)))
    : 0;
  const manifest = documents.map((document) => {
    const includedCharacters = Math.min(
      document.extractedText.length,
      perDocumentBudget,
    );
    return {
      id: document.id,
      name: document.name,
      visibility: document.visibility,
      updatedAt: document.updatedAt,
      sourceCharacters: document.extractedText.length,
      includedCharacters,
    };
  });
  const context = documents
    .map((document, index) => {
      const included = document.extractedText.slice(0, perDocumentBudget);
      const visibility =
        document.visibility === 'public'
          ? 'PUBLIC'
          : 'ONLY ME — owner-exclusive';
      return `[Document ${index + 1}] [${visibility}] ${document.name}\n${included}`;
    })
    .join('\n\n');
  return {
    context,
    documentCount: documents.length,
    totalEnabledDocuments: Number(countRow?.count || 0),
    truncatedDocuments: manifest.filter(
      (item) => item.includedCharacters < item.sourceCharacters,
    ).length,
    manifest,
  } satisfies BulkContextResult;
}

export async function retrieveOriginalSources(
  db: D1Database,
  query: string,
): Promise<RagSource[]> {
  const result = await db
    .prepare(
      `SELECT c.document_id AS documentId, d.name AS documentName,
       d.visibility AS visibility, c.position AS position, c.content AS content
       FROM document_chunks c
       INNER JOIN documents d ON d.id = c.document_id
       WHERE d.enabled = 1
       ORDER BY d.updated_at DESC, c.position ASC LIMIT 1200`,
    )
    .all<ChunkRow>();
  return rankChunks(query, result.results, 6);
}
