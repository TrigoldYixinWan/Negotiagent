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
    preparationStatus: text('preparation_status', {
      enum: ['unprepared', 'preparing', 'prepared', 'failed'],
    })
      .notNull()
      .default('unprepared'),
    currentPreparationRunId: text('current_preparation_run_id'),
    preparationRunIndex: integer('preparation_run_index').notNull().default(0),
    preparationStartedAt: integer('preparation_started_at'),
    preparationCompletedAt: integer('preparation_completed_at'),
    preparationError: text('preparation_error'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [index('idx_live_sessions_updated').on(table.updatedAt)],
);

export const liveSessionPreparations = sqliteTable(
  'live_session_preparations',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => liveSessions.id, { onDelete: 'cascade' }),
    segmentId: text('segment_id').notNull(),
    runIndex: integer('run_index').notNull(),
    clientEventId: text('client_event_id'),
    status: text('status', { enum: ['preparing', 'prepared', 'failed'] })
      .notNull()
      .default('preparing'),
    model: text('model'),
    fallbackUsed: integer('fallback_used', { mode: 'boolean' })
      .notNull()
      .default(false),
    documentCount: integer('document_count').notNull().default(0),
    sourceCharacterCount: integer('source_character_count')
      .notNull()
      .default(0),
    contextManifestJson: text('context_manifest_json').notNull().default('[]'),
    briefJson: text('brief_json').notNull().default('{}'),
    modulesJson: text('modules_json').notNull().default('{}'),
    sourceIndexJson: text('source_index_json').notNull().default('[]'),
    error: text('error'),
    createdAt: integer('created_at').notNull(),
    completedAt: integer('completed_at'),
  },
  (table) => [
    uniqueIndex('idx_live_preparations_session_run').on(
      table.sessionId,
      table.runIndex,
    ),
    uniqueIndex('idx_live_preparations_session_client_event').on(
      table.sessionId,
      table.clientEventId,
    ),
    index('idx_live_preparations_session_created').on(
      table.sessionId,
      table.createdAt,
    ),
  ],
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
    preparationRunId: text('preparation_run_id'),
    turnIndex: integer('turn_index'),
    lane: text('lane', { enum: ['workspace', 'chat'] }).notNull(),
    kind: text('kind').notNull(),
    nodeKey: text('node_key').notNull(),
    path: text('path').notNull(),
    position: integer('position').notNull(),
    content: text('content').notNull(),
    // Legacy column retained to preserve existing records; no current feature reads or writes it.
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
    index('idx_interaction_nodes_session_preparation').on(
      table.sessionId,
      table.preparationRunId,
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
    preparationRunId: text('preparation_run_id'),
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
    index('idx_interaction_events_session_preparation').on(
      table.sessionId,
      table.preparationRunId,
      table.sequence,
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
    preparationRunId: text('preparation_run_id'),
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
    index('idx_live_chat_session_preparation').on(
      table.sessionId,
      table.preparationRunId,
      table.turnIndex,
    ),
  ],
);

// Research tables are accessed only through the protected Sandbox repository.
export const sandboxCases = sqliteTable(
  'sandbox_cases',
  {
    id: text('id').primaryKey(),
    scenarioId: text('scenario_id').notNull(),
    sessionId: text('session_id').notNull(),
    split: text('split', {
      enum: [
        'preference_train',
        'critic_validation',
        'sandbox_dev',
        'final_test',
      ],
    }).notNull(),
    snapshotJson: text('snapshot_json').notNull(),
  },
  (table) => [index('idx_sandbox_case_split').on(table.split)],
);
export const sandboxFutureDialogue = sqliteTable('sandbox_future_dialogue', {
  caseId: text('case_id')
    .primaryKey()
    .references(() => sandboxCases.id),
  payloadJson: text('payload_json').notNull(),
});
export const sandboxRecords = sqliteTable(
  'sandbox_records',
  {
    id: text('id').primaryKey(),
    kind: text('kind', {
      enum: ['task', 'preference', 'memory', 'cache'],
    }).notNull(),
    payloadJson: text('payload_json').notNull(),
  },
  (table) => [index('idx_sandbox_record_kind').on(table.kind)],
);
export const sandboxReferences = sqliteTable('sandbox_references', {
  id: text('id').primaryKey(),
  caseId: text('case_id')
    .notNull()
    .references(() => sandboxCases.id),
  contentHash: text('content_hash').notNull(),
  payloadJson: text('payload_json').notNull(),
});
export const sandboxRuns = sqliteTable('sandbox_runs', {
  id: text('id').primaryKey(),
  referenceId: text('reference_id')
    .notNull()
    .references(() => sandboxReferences.id),
  manifestJson: text('manifest_json').notNull(),
  reportJson: text('report_json').notNull(),
  feedbackJson: text('feedback_json').notNull(),
});
export const sessionAssistantGraphs = sqliteTable('session_assistant_graphs', {
  preparationRunId: text('preparation_run_id')
    .primaryKey()
    .references(() => liveSessionPreparations.id),
  graphJson: text('graph_json').notNull(),
});
