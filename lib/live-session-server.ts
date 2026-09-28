import type {
  InteractionEvent,
  InteractionNode,
  LiveChatMessage,
  LiveSession,
  LiveSessionSnapshot,
  NodeAttitude,
} from './live-session';

type SessionRow = {
  id: string;
  title: string;
  mode: 'smart' | 'professional';
  activeStage: string;
  createdAt: number;
  updatedAt: number;
};

type NodeRow = {
  id: string;
  sessionId: string;
  parentNodeId: string | null;
  turnIndex: number | null;
  lane: 'workspace' | 'chat';
  kind: string;
  nodeKey: string;
  path: string;
  position: number;
  content: string;
  attitude: NodeAttitude;
  metadataJson: string;
  createdAt: number;
  updatedAt: number;
};

type EventRow = Omit<InteractionEvent, 'clientEventId'> & {
  clientEventId: string | null;
};

type MessageRow = Omit<LiveChatMessage, 'sentences' | 'sources'>;

export function storagePrefix(sessionId: string) {
  return `interaction-feedback/${sessionId}`;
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
  return { ...row, storagePrefix: storagePrefix(row.id) };
}

export async function loadLiveSessionSnapshot(
  db: D1Database,
  sessionId: string,
): Promise<LiveSessionSnapshot | null> {
  const session = await db
    .prepare(
      `SELECT id, title, mode, active_stage AS activeStage,
       created_at AS createdAt, updated_at AS updatedAt
       FROM live_sessions WHERE id = ? LIMIT 1`,
    )
    .bind(sessionId)
    .first<SessionRow>();
  if (!session) return null;

  const [nodeResult, eventResult, messageResult] = await Promise.all([
    db
      .prepare(
        `SELECT id, session_id AS sessionId, parent_node_id AS parentNodeId,
         turn_index AS turnIndex, lane, kind, node_key AS nodeKey, path,
         position, content, attitude, metadata_json AS metadataJson,
         created_at AS createdAt, updated_at AS updatedAt
         FROM interaction_nodes WHERE session_id = ?
         ORDER BY lane ASC, position ASC, created_at ASC`,
      )
      .bind(sessionId)
      .all<NodeRow>(),
    db
      .prepare(
        `SELECT id, session_id AS sessionId, node_id AS nodeId,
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
         role, content, created_at AS createdAt
         FROM live_chat_messages WHERE session_id = ?
         ORDER BY turn_index ASC, CASE role WHEN 'user' THEN 0 ELSE 1 END`,
      )
      .bind(sessionId)
      .all<MessageRow>(),
  ]);

  const nodes = nodeResult.results.map(toNode);
  const chatMessages = messageResult.results.map((message) => {
    const container = nodes.find(
      (node) => node.id === message.id && node.kind === 'assistant_message',
    );
    return {
      ...message,
      sentences: nodes.filter(
        (node) =>
          node.lane === 'chat' &&
          node.parentNodeId === message.id &&
          node.kind === 'assistant_sentence',
      ),
      sources: Array.isArray(container?.metadata.sources)
        ? container.metadata.sources
        : undefined,
    } as LiveChatMessage;
  });

  return {
    session: toSession(session),
    nodes,
    events: eventResult.results,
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
  const prefix = storagePrefix(sessionId);
  const metadata = { sessionId, recordType: 'interaction-trajectory' };
  await Promise.all([
    files.put(
      `${prefix}/session.json`,
      JSON.stringify(
        {
          session: snapshot.session,
          workspaceNodes: snapshot.nodes.filter((node) => node.lane === 'workspace'),
        },
        null,
        2,
      ),
      { httpMetadata: { contentType: 'application/json' }, customMetadata: metadata },
    ),
    files.put(
      `${prefix}/trajectory.json`,
      JSON.stringify(
        {
          sessionId,
          events: snapshot.events,
          feedback: snapshot.nodes
            .filter((node) => node.attitude !== 'neutral')
            .map((node) => ({
              nodeId: node.id,
              nodeKey: node.nodeKey,
              path: node.path,
              position: node.position,
              turnIndex: node.turnIndex,
              attitude: node.attitude,
            })),
        },
        null,
        2,
      ),
      { httpMetadata: { contentType: 'application/json' }, customMetadata: metadata },
    ),
    files.put(
      `${prefix}/chat.json`,
      JSON.stringify(
        {
          sessionId,
          messages: snapshot.chatMessages,
        },
        null,
        2,
      ),
      { httpMetadata: { contentType: 'application/json' }, customMetadata: metadata },
    ),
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
       (id, session_id, node_id, client_event_id, event_type, value, sequence, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      input.sessionId,
      input.nodeId ?? null,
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
