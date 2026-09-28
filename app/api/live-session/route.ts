import { getBindings } from '@/db/bindings';
import { PROCESS_STAGES, SEED_NODES, type NodeAttitude } from '@/lib/live-session';
import {
  appendInteractionEvent,
  loadLiveSessionSnapshot,
  storagePrefix,
  syncLiveSessionFolder,
} from '@/lib/live-session-server';

export const runtime = 'edge';

type UpdateBody = {
  sessionId?: string;
  action?: 'feedback' | 'goal' | 'stage' | 'mode' | 'technique';
  nodeId?: string;
  attitude?: NodeAttitude;
  gesture?: 'ctrl_left' | 'ctrl_right';
  checked?: boolean;
  stageId?: string;
  mode?: 'smart' | 'professional';
  techniqueId?: string;
  clientEventId?: string;
};

type StoredNode = {
  id: string;
  kind: string;
  attitude: NodeAttitude;
  path: string;
  position: number;
  turnIndex: number | null;
  metadataJson: string;
};

function json(data: unknown, init?: ResponseInit) {
  return Response.json(data, init);
}

function safeMetadata(value: string) {
  try {
    return JSON.parse(value) as Record<string, unknown>;
  } catch {
    return {};
  }
}

async function existingClientEvent(
  db: D1Database,
  sessionId: string,
  clientEventId: string | undefined,
) {
  if (!clientEventId) return false;
  const row = await db
    .prepare(
      `SELECT id FROM interaction_events
       WHERE session_id = ? AND client_event_id = ? LIMIT 1`,
    )
    .bind(sessionId, clientEventId)
    .first<{ id: string }>();
  return Boolean(row);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const sessionId = url.searchParams.get('sessionId')?.trim();
  if (!sessionId) {
    return json({ error: 'Session ID is required.' }, { status: 400 });
  }
  const { db, files } = getBindings();
  const artifact = url.searchParams.get('artifact');
  if (artifact) {
    if (!['session', 'trajectory', 'chat'].includes(artifact)) {
      return json({ error: 'Unknown session artifact.' }, { status: 400 });
    }
    const object = await files.get(`${storagePrefix(sessionId)}/${artifact}.json`);
    if (!object) return json({ error: 'Session artifact not found.' }, { status: 404 });
    return new Response(object.body, {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': `attachment; filename="${artifact}.json"`,
      },
    });
  }
  const snapshot = await loadLiveSessionSnapshot(db, sessionId);
  if (!snapshot) return json({ error: 'Live session not found.' }, { status: 404 });
  return json(snapshot);
}

export async function POST(request: Request) {
  const { db, files } = getBindings();
  const body = (await request.json().catch(() => ({}))) as { title?: string };
  const title = body.title?.trim().slice(0, 120) || 'Live negotiation session';
  const sessionId = crypto.randomUUID();
  const now = Date.now();
  const seedStatements = SEED_NODES.map((node) =>
    db
      .prepare(
        `INSERT INTO interaction_nodes
         (id, session_id, parent_node_id, turn_index, lane, kind, node_key,
          path, position, content, attitude, metadata_json, created_at, updated_at)
         VALUES (?, ?, NULL, NULL, 'workspace', ?, ?, ?, ?, ?, 'neutral', ?, ?, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        sessionId,
        node.kind,
        node.nodeKey,
        node.path,
        node.position,
        node.content,
        JSON.stringify(node.metadata),
        now,
        now,
      ),
  );

  await db.batch([
    db
      .prepare(
        `INSERT INTO live_sessions
         (id, title, mode, active_stage, created_at, updated_at)
         VALUES (?, ?, 'smart', 'prepare', ?, ?)`,
      )
      .bind(sessionId, title, now, now),
    ...seedStatements,
    db
      .prepare(
        `INSERT INTO interaction_events
         (id, session_id, node_id, client_event_id, event_type, value, sequence, created_at)
         VALUES (?, ?, NULL, ?, 'session_created', ?, 1, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        sessionId,
        crypto.randomUUID(),
        JSON.stringify({ mode: 'smart', activeStage: 'prepare' }),
        now,
      ),
  ]);

  await syncLiveSessionFolder(db, files, sessionId).catch(() => undefined);
  return json(await loadLiveSessionSnapshot(db, sessionId), { status: 201 });
}

export async function PATCH(request: Request) {
  const { db, files } = getBindings();
  const body = (await request.json()) as UpdateBody;
  const sessionId = body.sessionId?.trim();
  if (!sessionId || !body.action) {
    return json({ error: 'Session ID and update action are required.' }, { status: 400 });
  }
  if (body.clientEventId && body.clientEventId.length > 160) {
    return json({ error: 'Client event ID is too long.' }, { status: 400 });
  }

  const session = await db
    .prepare('SELECT id, mode, active_stage AS activeStage FROM live_sessions WHERE id = ? LIMIT 1')
    .bind(sessionId)
    .first<{ id: string; mode: string; activeStage: string }>();
  if (!session) return json({ error: 'Live session not found.' }, { status: 404 });

  if (await existingClientEvent(db, sessionId, body.clientEventId)) {
    return json(await loadLiveSessionSnapshot(db, sessionId));
  }

  const now = Date.now();

  if (body.action === 'feedback') {
    if (!body.nodeId || !['ctrl_left', 'ctrl_right'].includes(body.gesture ?? '')) {
      return json(
        { error: 'A sentence node and Ctrl gesture are required.' },
        { status: 400 },
      );
    }
    const node = await db
      .prepare(
        `SELECT id, kind, attitude, path, position, turn_index AS turnIndex,
         metadata_json AS metadataJson
         FROM interaction_nodes WHERE id = ? AND session_id = ? LIMIT 1`,
      )
      .bind(body.nodeId, sessionId)
      .first<StoredNode>();
    if (!node) return json({ error: 'Interactive sentence not found.' }, { status: 404 });

    const target: NodeAttitude =
      body.gesture === 'ctrl_left'
        ? node.attitude === 'like'
          ? 'neutral'
          : 'like'
        : node.attitude === 'dislike'
          ? 'neutral'
          : 'dislike';
    if (body.attitude && body.attitude !== target) {
      return json(
        { error: 'Feedback state does not match the supplied gesture.' },
        { status: 409 },
      );
    }
    await db
      .prepare('UPDATE interaction_nodes SET attitude = ?, updated_at = ? WHERE id = ?')
      .bind(target, now, node.id)
      .run();
    await appendInteractionEvent(db, {
      sessionId,
      nodeId: node.id,
      clientEventId: body.clientEventId,
      eventType: 'feedback_changed',
      value: {
        from: node.attitude,
        to: target,
        gesture: body.gesture,
        path: node.path,
        position: node.position,
        turnIndex: node.turnIndex,
      },
      createdAt: now,
    });
  } else if (body.action === 'goal') {
    if (!body.nodeId || typeof body.checked !== 'boolean') {
      return json({ error: 'A goal node and checked state are required.' }, { status: 400 });
    }
    const node = await db
      .prepare(
        `SELECT id, kind, attitude, path, position, turn_index AS turnIndex,
         metadata_json AS metadataJson
         FROM interaction_nodes WHERE id = ? AND session_id = ? LIMIT 1`,
      )
      .bind(body.nodeId, sessionId)
      .first<StoredNode>();
    if (!node || node.kind !== 'goal') {
      return json({ error: 'Goal node not found.' }, { status: 404 });
    }
    const metadata = { ...safeMetadata(node.metadataJson), checked: body.checked };
    await db
      .prepare('UPDATE interaction_nodes SET metadata_json = ?, updated_at = ? WHERE id = ?')
      .bind(JSON.stringify(metadata), now, node.id)
      .run();
    await appendInteractionEvent(db, {
      sessionId,
      nodeId: node.id,
      clientEventId: body.clientEventId,
      eventType: 'goal_toggled',
      value: { checked: body.checked, path: node.path },
      createdAt: now,
    });
  } else if (body.action === 'stage') {
    const stage = PROCESS_STAGES.find((item) => item.id === body.stageId);
    if (!stage) return json({ error: 'Select a valid negotiation stage.' }, { status: 400 });
    const stageNode = await db
      .prepare(
        `SELECT id FROM interaction_nodes
         WHERE session_id = ? AND node_key = ? LIMIT 1`,
      )
      .bind(sessionId, `process.${stage.id}`)
      .first<{ id: string }>();
    await db
      .prepare('UPDATE live_sessions SET active_stage = ?, updated_at = ? WHERE id = ?')
      .bind(stage.id, now, sessionId)
      .run();
    await appendInteractionEvent(db, {
      sessionId,
      nodeId: stageNode?.id,
      clientEventId: body.clientEventId,
      eventType: 'agenda_navigated',
      value: { from: session.activeStage, to: stage.id },
      createdAt: now,
    });
  } else if (body.action === 'mode') {
    if (!body.mode || !['smart', 'professional'].includes(body.mode)) {
      return json({ error: 'Select Smart or Professional mode.' }, { status: 400 });
    }
    await db
      .prepare('UPDATE live_sessions SET mode = ?, updated_at = ? WHERE id = ?')
      .bind(body.mode, now, sessionId)
      .run();
    await appendInteractionEvent(db, {
      sessionId,
      clientEventId: body.clientEventId,
      eventType: 'mode_changed',
      value: { from: session.mode, to: body.mode },
      createdAt: now,
    });
  } else if (body.action === 'technique') {
    const techniqueId = body.techniqueId?.trim().slice(0, 80) || null;
    const techniqueNode = techniqueId
      ? await db
          .prepare(
            `SELECT id FROM interaction_nodes
             WHERE session_id = ? AND node_key = ? LIMIT 1`,
          )
          .bind(sessionId, `technique.${techniqueId}.summary`)
          .first<{ id: string }>()
      : null;
    if (techniqueId && !techniqueNode) {
      return json({ error: 'Technique not found.' }, { status: 404 });
    }
    await appendInteractionEvent(db, {
      sessionId,
      nodeId: techniqueNode?.id,
      clientEventId: body.clientEventId,
      eventType: techniqueId ? 'technique_opened' : 'technique_closed',
      value: { techniqueId },
      createdAt: now,
    });
  }

  await db
    .prepare('UPDATE live_sessions SET updated_at = ? WHERE id = ?')
    .bind(now, sessionId)
    .run();
  await syncLiveSessionFolder(db, files, sessionId).catch(() => undefined);
  return json(await loadLiveSessionSnapshot(db, sessionId));
}
