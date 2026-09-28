import {
  type AnySQLiteColumn,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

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

export const liveSessions = sqliteTable(
  'live_sessions',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    mode: text('mode', { enum: ['smart', 'professional'] })
      .notNull()
      .default('smart'),
    activeStage: text('active_stage').notNull().default('prepare'),
    eventSequence: integer('event_sequence').notNull().default(1),
    chatSequence: integer('chat_sequence').notNull().default(0),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [index('idx_live_sessions_updated').on(table.updatedAt)],
);

export const interactionNodes = sqliteTable(
  'interaction_nodes',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => liveSessions.id, { onDelete: 'cascade' }),
    parentNodeId: text('parent_node_id').references(
      (): AnySQLiteColumn => interactionNodes.id,
      { onDelete: 'cascade' },
    ),
    turnIndex: integer('turn_index'),
    lane: text('lane', { enum: ['workspace', 'chat'] }).notNull(),
    kind: text('kind').notNull(),
    nodeKey: text('node_key').notNull(),
    path: text('path').notNull(),
    position: integer('position').notNull(),
    content: text('content').notNull(),
    attitude: text('attitude', { enum: ['neutral', 'like', 'dislike'] })
      .notNull()
      .default('neutral'),
    metadataJson: text('metadata_json').notNull().default('{}'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('idx_interaction_nodes_session_key').on(
      table.sessionId,
      table.nodeKey,
    ),
    index('idx_interaction_nodes_session_lane_position').on(
      table.sessionId,
      table.lane,
      table.position,
    ),
    index('idx_interaction_nodes_session_turn_position').on(
      table.sessionId,
      table.turnIndex,
      table.position,
    ),
  ],
);

export const interactionEvents = sqliteTable(
  'interaction_events',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => liveSessions.id, { onDelete: 'cascade' }),
    nodeId: text('node_id').references(() => interactionNodes.id, {
      onDelete: 'set null',
    }),
    clientEventId: text('client_event_id'),
    eventType: text('event_type').notNull(),
    value: text('value').notNull(),
    sequence: integer('sequence').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('idx_interaction_events_session_sequence').on(
      table.sessionId,
      table.sequence,
    ),
    uniqueIndex('idx_interaction_events_session_client_event').on(
      table.sessionId,
      table.clientEventId,
    ),
  ],
);

export const liveChatMessages = sqliteTable(
  'live_chat_messages',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => liveSessions.id, { onDelete: 'cascade' }),
    turnIndex: integer('turn_index').notNull(),
    role: text('role', { enum: ['user', 'assistant'] }).notNull(),
    content: text('content').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('idx_live_chat_session_turn_role').on(
      table.sessionId,
      table.turnIndex,
      table.role,
    ),
  ],
);
