import type {
  InteractionEvent,
  InteractionNode,
  LiveChatMessage,
  LiveSession,
  LiveSessionSnapshot,
  PreparationRun,
  PreparationStatus,
} from './live-session';

type SessionRow = {
  id: string;
  title: string;
  mode: 'smart' | 'professional';
  activeStage: string;
  preparationStatus: PreparationStatus;
  currentPreparationRunId: string | null;
  preparationRunIndex: number;
  preparationStartedAt: number | null;
  preparationCompletedAt: number | null;
  preparationError: string | null;
  createdAt: number;
  updatedAt: number;
};

type PreparationRow = {
  id: string;
  sessionId: string;
  segmentId: string;
  runIndex: number;
  clientEventId: string | null;
  status: 'preparing' | 'prepared' | 'failed';
  model: string | null;
  fallbackUsed: number;
  documentCount: number;
  sourceCharacterCount: number;
  contextManifestJson: string;
  briefJson: string;
  modulesJson: string;
  sourceIndexJson: string;
  error: string | null;
  createdAt: number;
  completedAt: number | null;
};

type NodeRow = {
  id: string;
  sessionId: string;
  parentNodeId: string | null;
  preparationRunId: string | null;
  turnIndex: number | null;
  lane: 'workspace' | 'chat';
  kind: string;
  nodeKey: string;
  path: string;
  position: number;
  content: string;
  metadataJson: string;
  createdAt: number;
  updatedAt: number;
};

type EventRow = Omit<InteractionEvent, 'clientEventId'> & {
  clientEventId: string | null;
};

type MessageRow = Omit<LiveChatMessage, 'sentences' | 'sources'>;

export function storagePrefix(sessionId: string) {
  return `negotiation-sessions/${sessionId}`;
}

function parseMetadata(value: string) {
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function toNode(row: NodeRow): InteractionNode {
  const { metadataJson, ...node } = row;
  return { ...node, metadata: parseMetadata(metadataJson) };
}

function toSession(row: SessionRow): LiveSession {
  return { ...row, preparation: null, storagePrefix: storagePrefix(row.id) };
}

function toPreparation(row: PreparationRow): PreparationRun {
  const parse = (value: string) => {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      return null;
    }
  };
  return {
    runId: row.id,
    segmentId: row.segmentId,
    runIndex: row.runIndex,
    status: row.status,
    clientEventId: row.clientEventId,
    model: row.model,
    fallbackUsed: Boolean(row.fallbackUsed),
    documentCount: row.documentCount,
    sourceCharacterCount: row.sourceCharacterCount,
    contextManifest: (parse(row.contextManifestJson) ||
      []) as PreparationRun['contextManifest'],
    brief: parse(row.briefJson) as PreparationRun['brief'],
    modules: parse(row.modulesJson) as PreparationRun['modules'],
    sources: (parse(row.sourceIndexJson) || []) as PreparationRun['sources'],
    error: row.error,
    startedAt: row.createdAt,
    completedAt: row.completedAt,
  };
}

function hydrateChatMessages(
  messageRows: MessageRow[],
  nodes: InteractionNode[],
): LiveChatMessage[] {
  const containerById = new Map(
    nodes
      .filter((node) => node.kind === 'assistant_message')
      .map((node) => [node.id, node]),
  );
  const sentencesByParent = new Map<string, InteractionNode[]>();
  for (const node of nodes) {
    if (node.kind !== 'assistant_sentence' || !node.parentNodeId) continue;
    const sentences = sentencesByParent.get(node.parentNodeId) || [];
    sentences.push(node);
    sentencesByParent.set(node.parentNodeId, sentences);
  }

  return messageRows.map((message) => {
    const container = containerById.get(message.id);
    return {
      ...message,
      sentences: sentencesByParent.get(message.id) || [],
      sources: Array.isArray(container?.metadata.sources)
        ? container.metadata.sources
        : undefined,
    } as LiveChatMessage;
  });
}

async function loadAllLiveChatMessages(db: D1Database, sessionId: string) {
  const [nodeResult, messageResult] = await Promise.all([
    db
      .prepare(
        `SELECT id, session_id AS sessionId, parent_node_id AS parentNodeId,
         preparation_run_id AS preparationRunId, turn_index AS turnIndex,
         lane, kind, node_key AS nodeKey, path,
         position, content, metadata_json AS metadataJson,
         created_at AS createdAt, updated_at AS updatedAt
         FROM interaction_nodes
         WHERE session_id = ? AND lane = 'chat'
         ORDER BY position ASC, created_at ASC`,
      )
      .bind(sessionId)
      .all<NodeRow>(),
    db
      .prepare(
        `SELECT id, session_id AS sessionId, turn_index AS turnIndex,
         preparation_run_id AS preparationRunId, role, content,
         created_at AS createdAt
         FROM live_chat_messages
         WHERE session_id = ?
         ORDER BY turn_index ASC, CASE role WHEN 'user' THEN 0 ELSE 1 END`,
      )
      .bind(sessionId)
      .all<MessageRow>(),
  ]);

  return hydrateChatMessages(
    messageResult.results,
    nodeResult.results.map(toNode),
  );
}

export async function loadLiveSessionSnapshot(
  db: D1Database,
  sessionId: string,
): Promise<LiveSessionSnapshot | null> {
  const session = await db
    .prepare(
      `SELECT id, title, mode, active_stage AS activeStage,
       preparation_status AS preparationStatus,
       current_preparation_run_id AS currentPreparationRunId,
       preparation_run_index AS preparationRunIndex,
       preparation_started_at AS preparationStartedAt,
       preparation_completed_at AS preparationCompletedAt,
       preparation_error AS preparationError,
       created_at AS createdAt, updated_at AS updatedAt
       FROM live_sessions WHERE id = ? LIMIT 1`,
    )
    .bind(sessionId)
    .first<SessionRow>();
  if (!session) return null;

  const [preparationResult, nodeResult, eventResult, messageResult] =
    await Promise.all([
      db
        .prepare(
          `SELECT id, session_id AS sessionId, segment_id AS segmentId,
         run_index AS runIndex, client_event_id AS clientEventId, status, model,
         fallback_used AS fallbackUsed, document_count AS documentCount,
         source_character_count AS sourceCharacterCount,
         context_manifest_json AS contextManifestJson, brief_json AS briefJson,
         modules_json AS modulesJson, source_index_json AS sourceIndexJson,
         error, created_at AS createdAt, completed_at AS completedAt
         FROM live_session_preparations WHERE session_id = ?
         ORDER BY run_index ASC`,
        )
        .bind(sessionId)
        .all<PreparationRow>(),
      db
        .prepare(
          `SELECT id, session_id AS sessionId, parent_node_id AS parentNodeId,
         preparation_run_id AS preparationRunId, turn_index AS turnIndex,
         lane, kind, node_key AS nodeKey, path,
         position, content, metadata_json AS metadataJson,
         created_at AS createdAt, updated_at AS updatedAt
         FROM interaction_nodes
         WHERE session_id = ? AND preparation_run_id = ?
         ORDER BY lane ASC, position ASC, created_at ASC`,
        )
        .bind(sessionId, session.currentPreparationRunId || '')
        .all<NodeRow>(),
      db
        .prepare(
          `SELECT id, session_id AS sessionId, node_id AS nodeId,
         preparation_run_id AS preparationRunId,
         client_event_id AS clientEventId, event_type AS eventType,
         value, sequence, created_at AS createdAt
         FROM interaction_events WHERE session_id = ?
         ORDER BY sequence ASC`,
        )
        .bind(sessionId)
        .all<EventRow>(),
      db
        .prepare(
          `SELECT id, session_id AS sessionId, turn_index AS turnIndex,
         preparation_run_id AS preparationRunId, role, content,
         created_at AS createdAt
         FROM live_chat_messages
         WHERE session_id = ? AND preparation_run_id = ?
         ORDER BY turn_index ASC, CASE role WHEN 'user' THEN 0 ELSE 1 END`,
        )
        .bind(sessionId, session.currentPreparationRunId || '')
        .all<MessageRow>(),
    ]);

  const preparationHistory = preparationResult.results.map(toPreparation);
  const preparationRun =
    preparationHistory.find(
      (preparation) => preparation.runId === session.currentPreparationRunId,
    ) || null;
  const nodes = nodeResult.results.map(toNode);
  const chatMessages = hydrateChatMessages(messageResult.results, nodes);

  const liveSession = toSession(session);
  const graphRow = session.currentPreparationRunId
    ? await db
        .prepare(
          'SELECT graph_json AS graphJson FROM session_assistant_graphs WHERE preparation_run_id = ?',
        )
        .bind(session.currentPreparationRunId)
        .first<{ graphJson: string }>()
    : null;
  const preparedGraph = graphRow
    ? (
        JSON.parse(graphRow.graphJson) as {
          assistantGraph: import('./negotiation-graph').AssistantGraph;
          snapshot?: import('./negotiation-graph').CaseSnapshot;
        }
      )
    : null;
  const assistantGraph = preparedGraph?.assistantGraph ?? null;
  const sourceIds = new Set(assistantGraph?.graph.evidence.map((e) => e.chunkId) ?? []);
  liveSession.preparation = preparationRun;
  return {
    assistantGraph,
    assistantSources: preparedGraph?.snapshot?.chunks.filter((c) => sourceIds.has(c.id)) ?? [],
    session: liveSession,
    preparationStatus: session.preparationStatus,
    preparationRun,
    preparationHistory,
    nodes,
    events: eventResult.results.filter(
      (event) => event.eventType !== 'feedback_changed',
    ),
    chatMessages,
  };
}

export async function syncLiveSessionFolder(
  db: D1Database,
  files: R2Bucket,
  sessionId: string,
) {
  const snapshot = await loadLiveSessionSnapshot(db, sessionId);
  if (!snapshot) return;
  const allChatMessages = await loadAllLiveChatMessages(db, sessionId);
  const prefix = storagePrefix(sessionId);
  const metadata = { sessionId, recordType: 'interaction-trajectory' };
  const chatSegments = snapshot.preparationHistory.map((run) => ({
    preparationRunId: run.runId,
    segmentId: run.segmentId,
    runIndex: run.runIndex,
    messages: allChatMessages.filter(
      (message) => message.preparationRunId === run.runId,
    ),
  }));
  const unscopedMessages = allChatMessages.filter(
    (message) => !message.preparationRunId,
  );
  await Promise.all([
    files.put(
      `${prefix}/session.json`,
      JSON.stringify(
        {
          session: snapshot.session,
          preparation: snapshot.preparationRun,
          workspaceNodes: snapshot.nodes.filter(
            (node) => node.lane === 'workspace',
          ),
        },
        null,
        2,
      ),
      {
        httpMetadata: { contentType: 'application/json' },
        customMetadata: metadata,
      },
    ),
    files.put(
      `${prefix}/trajectory.json`,
      JSON.stringify(
        {
          sessionId,
          currentPreparationRunId: snapshot.session.currentPreparationRunId,
          preparationHistory: snapshot.preparationHistory.map((run) => ({
            runId: run.runId,
            segmentId: run.segmentId,
            runIndex: run.runIndex,
            status: run.status,
            startedAt: run.startedAt,
            completedAt: run.completedAt,
          })),
          events: snapshot.events,
        },
        null,
        2,
      ),
      {
        httpMetadata: { contentType: 'application/json' },
        customMetadata: metadata,
      },
    ),
    files.put(
      `${prefix}/chat.json`,
      JSON.stringify(
        {
          sessionId,
          currentPreparationRunId: snapshot.session.currentPreparationRunId,
          messages: allChatMessages,
          currentMessages: snapshot.chatMessages,
          segments: chatSegments,
          ...(unscopedMessages.length ? { unscopedMessages } : {}),
        },
        null,
        2,
      ),
      {
        httpMetadata: { contentType: 'application/json' },
        customMetadata: metadata,
      },
    ),
    ...(snapshot.preparationRun
      ? [
          files.put(
            `${prefix}/preparations/${snapshot.preparationRun.runId}.json`,
            JSON.stringify(snapshot.preparationRun, null, 2),
            {
              httpMetadata: { contentType: 'application/json' },
              customMetadata: {
                ...metadata,
                preparationRunId: snapshot.preparationRun.runId,
              },
            },
          ),
          files.put(
            `${prefix}/chat/${snapshot.preparationRun.runId}.json`,
            JSON.stringify(
              {
                sessionId,
                preparationRunId: snapshot.preparationRun.runId,
                segmentId: snapshot.preparationRun.segmentId,
                runIndex: snapshot.preparationRun.runIndex,
                messages: snapshot.chatMessages,
              },
              null,
              2,
            ),
            {
              httpMetadata: { contentType: 'application/json' },
              customMetadata: {
                sessionId,
                recordType: 'interaction-chat-segment',
                preparationRunId: snapshot.preparationRun.runId,
              },
            },
          ),
        ]
      : []),
  ]);
}

export async function nextEventSequence(db: D1Database, sessionId: string) {
  const row = await db
    .prepare(
      `UPDATE live_sessions SET event_sequence = event_sequence + 1
       WHERE id = ? RETURNING event_sequence AS sequence`,
    )
    .bind(sessionId)
    .first<{ sequence: number }>();
  return Number(row?.sequence || 1);
}

export async function nextChatTurnIndex(db: D1Database, sessionId: string) {
  const row = await db
    .prepare(
      `UPDATE live_sessions SET chat_sequence = chat_sequence + 1
       WHERE id = ? RETURNING chat_sequence AS turnIndex`,
    )
    .bind(sessionId)
    .first<{ turnIndex: number }>();
  return Number(row?.turnIndex || 1);
}

export async function appendInteractionEvent(
  db: D1Database,
  input: {
    sessionId: string;
    nodeId?: string | null;
    preparationRunId?: string | null;
    clientEventId?: string | null;
    eventType: string;
    value: unknown;
    createdAt?: number;
  },
) {
  if (input.clientEventId) {
    const existing = await db
      .prepare(
        `SELECT id, sequence FROM interaction_events
         WHERE session_id = ? AND client_event_id = ? LIMIT 1`,
      )
      .bind(input.sessionId, input.clientEventId)
      .first<{ id: string; sequence: number }>();
    if (existing) return { ...existing, duplicate: true };
  }

  const id = crypto.randomUUID();
  const sequence = await nextEventSequence(db, input.sessionId);
  await db
    .prepare(
      `INSERT INTO interaction_events
       (id, session_id, node_id, preparation_run_id, client_event_id,
        event_type, value, sequence, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      input.sessionId,
      input.nodeId ?? null,
      input.preparationRunId ?? null,
      input.clientEventId ?? null,
      input.eventType,
      JSON.stringify(input.value),
      sequence,
      input.createdAt ?? Date.now(),
    )
    .run();
  return { id, sequence, duplicate: false };
}

export function splitIntoSentences(content: string) {
  const cleaned = content
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .trim();
  if (!cleaned) return [];
  try {
    const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' });
    return [...segmenter.segment(cleaned)]
      .map(({ segment }) => segment.trim())
      .filter((segment) => /[\p{L}\p{N}]/u.test(segment));
  } catch {
    return cleaned
      .split(/(?<=[.!?])\s+(?=[A-Z0-9])/)
      .map((segment) => segment.trim())
      .filter((segment) => /[A-Za-z0-9]/.test(segment));
  }
}
