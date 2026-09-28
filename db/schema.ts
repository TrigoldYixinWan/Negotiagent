import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const documents = sqliteTable(
  'documents',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    fileType: text('file_type').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    objectKey: text('object_key').notNull(),
    extractedText: text('extracted_text').notNull(),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    chunkCount: integer('chunk_count').notNull().default(0),
    status: text('status').notNull().default('ready'),
    visibility: text('visibility', { enum: ['public', 'only_me'] })
      .notNull()
      .default('only_me'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('idx_documents_enabled_updated').on(table.enabled, table.updatedAt),
  ],
);

export const documentChunks = sqliteTable(
  'document_chunks',
  {
    id: text('id').primaryKey(),
    documentId: text('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    content: text('content').notNull(),
    characterCount: integer('character_count').notNull(),
  },
  (table) => [
    index('idx_document_chunks_document_position').on(
      table.documentId,
      table.position,
    ),
  ],
);
