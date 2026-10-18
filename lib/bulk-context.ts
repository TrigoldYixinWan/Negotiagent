import type { DocumentVisibility, RagSource } from './document-types';
import type { PreparationManifestItem } from './live-session';
import { chunkText, rankChunks } from './rag';

type DocumentRow = {
  id: string;
  name: string;
  visibility: DocumentVisibility;
  extractedText: string;
  updatedAt: number;
};

export type PreparationDocument = DocumentRow;

export type PreparationDocumentSelection = {
  documentIds?: string[];
  visibilities?: DocumentVisibility[];
};

export type PreparationDocumentBatch = {
  batchIndex: number;
  visibility: DocumentVisibility;
  content: string;
  documentIds: string[];
  characterCount: number;
};

export type PreparationCorpus = {
  documents: PreparationDocument[];
  batches: PreparationDocumentBatch[];
  batchesByVisibility: Record<DocumentVisibility, PreparationDocumentBatch[]>;
  manifest: PreparationManifestItem[];
  sourceCharacterCount: number;
  selection: {
    scope: 'enabled_documents';
    documentIds: string[];
    visibilities: DocumentVisibility[];
    labels: ['visibility', 'enabled'];
  };
};

export class PreparationScopeError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'PreparationScopeError';
    this.statusCode = statusCode;
  }
}

const PREPARATION_PAGE_SIZE = 8;
const PREPARATION_CHUNK_CHARACTERS = 12_000;
const PREPARATION_BATCH_CHARACTERS = 36_000;
const MAX_PREPARATION_DOCUMENTS = 120;
const MAX_PREPARATION_CHARACTERS = 600_000;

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
    ? Math.max(
        1_200,
        Math.min(14_000, Math.floor(totalBudget / documents.length)),
      )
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

function normalizedPreparationSelection(
  selection: PreparationDocumentSelection,
) {
  const documentIds = [...new Set(selection.documentIds ?? [])]
    .filter((value): value is string => typeof value === 'string')
    .map((value) => value.trim())
    .filter(Boolean)
    .slice(0, 80);
  const visibilities = [...new Set(selection.visibilities ?? [])].filter(
    (value): value is DocumentVisibility =>
      value === 'public' || value === 'only_me',
  );
  return {
    documentIds,
    visibilities:
      visibilities.length > 0
        ? visibilities
        : (['public', 'only_me'] as DocumentVisibility[]),
  };
}

function completeDocumentParts(document: PreparationDocument) {
  if (!document.extractedText.length) return [''];
  const parts: string[] = [];
  for (
    let offset = 0;
    offset < document.extractedText.length;
    offset += PREPARATION_CHUNK_CHARACTERS
  ) {
    parts.push(
      document.extractedText.slice(
        offset,
        offset + PREPARATION_CHUNK_CHARACTERS,
      ),
    );
  }
  return parts;
}

function buildPreparationBatches(
  documents: PreparationDocument[],
  visibility: DocumentVisibility,
) {
  const batches: PreparationDocumentBatch[] = [];
  let pieces: string[] = [];
  let documentIds = new Set<string>();
  let characterCount = 0;

  const flush = () => {
    if (!pieces.length) return;
    batches.push({
      batchIndex: batches.length,
      visibility,
      content: pieces.join('\n\n'),
      documentIds: [...documentIds],
      characterCount,
    });
    pieces = [];
    documentIds = new Set<string>();
    characterCount = 0;
  };

  documents.forEach((document, documentIndex) => {
    const parts = completeDocumentParts(document);
    parts.forEach((part, partIndex) => {
      const label =
        visibility === 'public' ? 'PUBLIC' : 'ONLY ME — owner-exclusive';
      const piece = `[Document ${documentIndex + 1}; ID ${document.id}; ${label}; Part ${partIndex + 1}/${parts.length}] ${document.name}\n${part}`;
      if (
        pieces.length &&
        characterCount + piece.length > PREPARATION_BATCH_CHARACTERS
      ) {
        flush();
      }
      pieces.push(piece);
      documentIds.add(document.id);
      characterCount += piece.length;
    });
  });
  flush();
  return batches;
}

function createPreparationCorpus(
  documents: PreparationDocument[],
  selection: ReturnType<typeof normalizedPreparationSelection>,
  workspaceMode: 'cloud' | 'local',
): PreparationCorpus {
  let sourceCharacterCount = 0;
  if (documents.length > MAX_PREPARATION_DOCUMENTS) {
    throw new PreparationScopeError(
      `Preparation includes more than ${MAX_PREPARATION_DOCUMENTS} enabled documents. Select a smaller document set and try again.`,
      413,
    );
  }
  for (const document of documents) {
    sourceCharacterCount += document.extractedText.length;
    if (sourceCharacterCount > MAX_PREPARATION_CHARACTERS) {
      throw new PreparationScopeError(
        `Preparation source text exceeds ${MAX_PREPARATION_CHARACTERS.toLocaleString('en-US')} characters. Select fewer documents so every selected document can be processed completely.`,
        413,
      );
    }
  }
  const manifest = documents.map((document) => ({
    id: document.id,
    name: document.name,
    visibility: document.visibility,
    updatedAt: document.updatedAt,
    sourceCharacters: document.extractedText.length,
    chunkCount: Math.max(
      1,
      Math.ceil(document.extractedText.length / PREPARATION_CHUNK_CHARACTERS),
    ),
    processedCharacters: document.extractedText.length,
    workspaceMode,
  }));
  const publicBatches = buildPreparationBatches(
    documents.filter((document) => document.visibility === 'public'),
    'public',
  );
  const ownerBatches = buildPreparationBatches(
    documents.filter((document) => document.visibility === 'only_me'),
    'only_me',
  ).map((batch) => ({
    ...batch,
    batchIndex: batch.batchIndex + publicBatches.length,
  }));
  return {
    documents,
    batches: [...publicBatches, ...ownerBatches],
    batchesByVisibility: { public: publicBatches, only_me: ownerBatches },
    manifest,
    sourceCharacterCount,
    selection: {
      scope: 'enabled_documents',
      documentIds: selection.documentIds,
      visibilities: selection.visibilities,
      labels: ['visibility', 'enabled'],
    },
  };
}

export function buildPreparationCorpusFromDocuments(
  input: unknown,
  requestedSelection: PreparationDocumentSelection = {},
) {
  if (!Array.isArray(input)) {
    throw new PreparationScopeError(
      'Local workspace documents must be an array.',
    );
  }
  if (input.length > MAX_PREPARATION_DOCUMENTS) {
    throw new PreparationScopeError(
      `Preparation includes more than ${MAX_PREPARATION_DOCUMENTS} enabled documents. Select a smaller document set and try again.`,
      413,
    );
  }
  const selection = normalizedPreparationSelection(requestedSelection);
  const selectedIds = new Set(selection.documentIds);
  const selectedVisibilities = new Set(selection.visibilities);
  const seen = new Set<string>();
  const documents = input
    .map((value, index) => {
      if (!value || typeof value !== 'object') {
        throw new PreparationScopeError(
          `Local workspace document ${index + 1} is invalid.`,
        );
      }
      const record = value as Record<string, unknown>;
      const id = typeof record.id === 'string' ? record.id.trim() : '';
      const name = typeof record.name === 'string' ? record.name.trim() : '';
      const extractedText =
        typeof record.extractedText === 'string'
          ? record.extractedText.trim()
          : '';
      const visibility = record.visibility;
      const updatedAt = Number(record.updatedAt);
      if (!id || !name || !extractedText) {
        throw new PreparationScopeError(
          `Local workspace document ${index + 1} is missing its ID, name, or extracted text.`,
        );
      }
      if (id.length > 160 || name.length > 240) {
        throw new PreparationScopeError(
          `Local workspace document ${index + 1} has an ID or name that is too long.`,
        );
      }
      if (visibility !== 'public' && visibility !== 'only_me') {
        throw new PreparationScopeError(
          `Local workspace document ${index + 1} has an invalid visibility label.`,
        );
      }
      if (seen.has(id)) {
        throw new PreparationScopeError(
          `Local workspace document ID ${id} is duplicated.`,
        );
      }
      seen.add(id);
      return {
        id,
        name,
        visibility,
        extractedText,
        updatedAt: Number.isFinite(updatedAt) ? updatedAt : Date.now(),
      } satisfies PreparationDocument;
    })
    .filter(
      (document) =>
        (!selectedIds.size || selectedIds.has(document.id)) &&
        selectedVisibilities.has(document.visibility),
    );
  return createPreparationCorpus(documents, selection, 'local');
}

export async function loadPreparationCorpus(
  db: D1Database,
  requestedSelection: PreparationDocumentSelection = {},
): Promise<PreparationCorpus> {
  const selection = normalizedPreparationSelection(requestedSelection);
  const documents: PreparationDocument[] = [];
  let afterId = '';

  while (true) {
    const conditions = ['enabled = 1', 'id > ?'];
    const bindings: string[] = [afterId];
    if (selection.documentIds.length) {
      conditions.push(
        `id IN (${selection.documentIds.map(() => '?').join(',')})`,
      );
      bindings.push(...selection.documentIds);
    }
    conditions.push(
      `visibility IN (${selection.visibilities.map(() => '?').join(',')})`,
    );
    bindings.push(...selection.visibilities);
    const page = await db
      .prepare(
        `SELECT id, name, visibility, extracted_text AS extractedText,
         updated_at AS updatedAt
         FROM documents
         WHERE ${conditions.join(' AND ')}
         ORDER BY id ASC LIMIT ${PREPARATION_PAGE_SIZE}`,
      )
      .bind(...bindings)
      .all<DocumentRow>();
    if (!page.results.length) break;

    for (const document of page.results) {
      if (documents.length + 1 > MAX_PREPARATION_DOCUMENTS) {
        throw new PreparationScopeError(
          `Preparation includes more than ${MAX_PREPARATION_DOCUMENTS} enabled documents. Select a smaller document set and try again.`,
          413,
        );
      }
      documents.push(document);
    }
    afterId = page.results[page.results.length - 1].id;
    if (page.results.length < PREPARATION_PAGE_SIZE) break;
  }

  return createPreparationCorpus(documents, selection, 'cloud');
}

export function retrieveOriginalSourcesFromCorpus(
  corpus: PreparationCorpus,
  query: string,
  options: { documentIds?: string[]; limit?: number } = {},
) {
  const documentIds = new Set(options.documentIds ?? []);
  const rows = corpus.documents
    .filter((document) => !documentIds.size || documentIds.has(document.id))
    .flatMap((document) =>
      chunkText(document.extractedText).map((content, position) => ({
        documentId: document.id,
        documentName: document.name,
        visibility: document.visibility,
        position,
        content,
      })),
    );
  return rankChunks(query, rows, Math.max(1, Math.min(options.limit ?? 6, 12)));
}

export async function retrieveOriginalSources(
  db: D1Database,
  query: string,
  options: { documentIds?: string[]; limit?: number } = {},
): Promise<RagSource[]> {
  const documentIds = [...new Set(options.documentIds ?? [])].filter(Boolean);
  const groups = documentIds.length
    ? Array.from({ length: Math.ceil(documentIds.length / 80) }, (_, index) =>
        documentIds.slice(index * 80, index * 80 + 80),
      )
    : [[]];
  const rows: ChunkRow[] = [];
  for (const group of groups) {
    const documentFilter = group.length
      ? ` AND d.id IN (${group.map(() => '?').join(',')})`
      : '';
    const result = await db
      .prepare(
        `SELECT c.document_id AS documentId, d.name AS documentName,
         d.visibility AS visibility, c.position AS position, c.content AS content
         FROM document_chunks c
         INNER JOIN documents d ON d.id = c.document_id
         WHERE d.enabled = 1${documentFilter}
         ORDER BY d.updated_at DESC, c.position ASC LIMIT 1200`,
      )
      .bind(...group)
      .all<ChunkRow>();
    rows.push(...result.results);
  }
  return rankChunks(query, rows, Math.max(1, Math.min(options.limit ?? 6, 12)));
}
