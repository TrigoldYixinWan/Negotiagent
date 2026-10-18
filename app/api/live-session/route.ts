import { getBindings } from '@/db/bindings';
import { adaptPreparedNegotiation } from '@/lib/prepared-graph';
import { PreparationScopeError } from '@/lib/bulk-context';
import type { PreparationDocument } from '@/lib/bulk-context';
import type { RagSource } from '@/lib/document-types';
import {
  PROCESS_STAGES,
  type PreparedModuleItem,
  type PreparationStatus,
} from '@/lib/live-session';
import {
  appendInteractionEvent,
  loadLiveSessionSnapshot,
  splitIntoSentences,
  storagePrefix,
  syncLiveSessionFolder,
} from '@/lib/live-session-server';
import {
  buildNegotiationPreparation,
  type NegotiationPreparationResult,
} from '@/lib/negotiation-preparation';
import { LlmConfigError, resolveLlmConfig } from '@/lib/llm-config';
import { goalResult, linkNegotiationGoals } from '@/lib/negotiation-goals';

export const runtime = 'edge';

type UpdateBody = {
  sessionId?: string;
  action?: 'goal' | 'link_goals' | 'stage' | 'mode' | 'technique' | 'prepare';
  outcome?: string;
  nodeId?: string;
  checked?: boolean;
  stageId?: string;
  mode?: 'smart' | 'professional';
  techniqueId?: string;
  clientEventId?: string;
  apiUrl?: string;
  apiKey?: string;
  model?: string;
  workspaceMode?: 'cloud' | 'local';
  workspaceDocuments?: PreparationDocument[];
};

type StoredNode = {
  id: string;
  kind: string;
  path: string;
  preparationRunId: string | null;
  metadataJson: string;
};

type StoredSession = {
  id: string;
  mode: 'smart' | 'professional';
  activeStage: string;
  preparationStatus: PreparationStatus;
  currentPreparationRunId: string | null;
  preparationStartedAt: number | null;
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

function safePreparationError(error: unknown) {
  if (error instanceof PreparationScopeError) return error.message;
  if (error instanceof Error) return error.message.slice(0, 500);
  return 'Negotiation preparation failed.';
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

function firstSentence(item: PreparedModuleItem, fallback: string) {
  return splitIntoSentences(item.sentences.join(' '))[0] || fallback;
}

function sourcesForItem(
  result: NegotiationPreparationResult,
  key: keyof NegotiationPreparationResult['moduleSources'],
  item: PreparedModuleItem,
) {
  const available = result.moduleSources[key];
  return item.sourceNumbers
    .map((number) => available[number - 1])
    .filter((source): source is RagSource => Boolean(source));
}

function preparedNodeStatements(
  db: D1Database,
  input: {
    sessionId: string;
    runId: string;
    runIndex: number;
    result: NegotiationPreparationResult;
    now: number;
  },
) {
  const statements: D1PreparedStatement[] = [];
  const addNode = (node: {
    kind: string;
    key: string;
    path: string;
    position: number;
    content: string;
    metadata: Record<string, unknown>;
  }) => {
    statements.push(
      db
        .prepare(
          `INSERT INTO interaction_nodes
           (id, session_id, parent_node_id, preparation_run_id, turn_index,
            lane, kind, node_key, path, position, content,
            metadata_json, created_at, updated_at)
           VALUES (?, ?, NULL, ?, NULL, 'workspace', ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          input.sessionId,
          input.runId,
          node.kind,
          `preparation.${input.runId}.${node.key}`,
          node.path,
          node.position,
          node.content,
          JSON.stringify({
            ...node.metadata,
            preparationRunId: input.runId,
            runIndex: input.runIndex,
            promptVersion: input.result.promptVersion,
          }),
          input.now,
          input.now,
        ),
    );
  };

  PROCESS_STAGES.forEach((stage, index) => {
    const item = input.result.modules.process[index];
    addNode({
      kind: 'process',
      key: `process.${stage.id}`,
      path: `workspace.preparation.${input.runIndex}.process.${String(index + 1).padStart(2, '0')}`,
      position: 10 + index * 10,
      content: firstSentence(
        item,
        `Review the ${stage.label.toLowerCase()} stage.`,
      ),
      metadata: {
        stageId: stage.id,
        stageIndex: index,
        label: item.label,
        sources: sourcesForItem(input.result, 'process', item),
      },
    });
  });

  input.result.modules.agenda.forEach((item, index) => {
    addNode({
      kind: 'agenda',
      key: `agenda.${item.id}`,
      path: `workspace.preparation.${input.runIndex}.agenda.${String(index + 1).padStart(2, '0')}`,
      position: 110 + index * 10,
      content: firstSentence(
        item,
        'Review this agenda item before proceeding.',
      ),
      metadata: {
        time: item.time || `00:${String(index * 15).padStart(2, '0')}`,
        label: item.label,
        stageId: item.stageId || PROCESS_STAGES[Math.min(index + 1, 4)].id,
        sources: sourcesForItem(input.result, 'agenda', item),
      },
    });
  });

  input.result.modules.goals.forEach((item, index) => {
    addNode({
      kind: 'goal',
      key: `goal.${item.id}`,
      path: `workspace.preparation.${input.runIndex}.goals.${String(index + 1).padStart(2, '0')}`,
      position: 210 + index * 10,
      content: firstSentence(item, 'Confirm this negotiation outcome.'),
      metadata: {
        checked: false,
        label: item.label,
        sources: sourcesForItem(input.result, 'goals', item),
      },
    });
  });

  input.result.modules.techniques.forEach((item, index) => {
    const sentences = splitIntoSentences(item.sentences.join(' '));
    const sources = sourcesForItem(input.result, 'techniques', item);
    addNode({
      kind: 'technique_summary',
      key: `technique.${item.id}.summary`,
      path: `workspace.preparation.${input.runIndex}.techniques.${item.id}.summary`,
      position: 310 + index * 10,
      content: sentences[0] || `Use ${item.label.toLowerCase()} deliberately.`,
      metadata: { techniqueId: item.id, label: item.label, sources },
    });
    (sentences.slice(1, 3).length
      ? sentences.slice(1, 3)
      : [
          'Pause, test the response, and update the next move from observed evidence.',
        ]
    ).forEach((content, guidanceIndex) => {
      addNode({
        kind: 'technique_guidance',
        key: `technique.${item.id}.guidance.${String(guidanceIndex + 1).padStart(2, '0')}`,
        path: `workspace.preparation.${input.runIndex}.techniques.${item.id}.guidance.${String(guidanceIndex + 1).padStart(2, '0')}`,
        position: 311 + index * 10 + guidanceIndex,
        content,
        metadata: { techniqueId: item.id, sources },
      });
    });
  });
  return statements;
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
    const object = await files.get(
      `${storagePrefix(sessionId)}/${artifact}.json`,
    );
    if (!object)
      return json({ error: 'Session artifact not found.' }, { status: 404 });
    return new Response(object.body, {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': `attachment; filename="${artifact}.json"`,
      },
    });
  }
  const snapshot = await loadLiveSessionSnapshot(db, sessionId);
  if (!snapshot)
    return json({ error: 'Live session not found.' }, { status: 404 });
  return json(snapshot);
}

export async function POST(request: Request) {
  const { db, files } = getBindings();
  const body = (await request.json().catch(() => ({}))) as { title?: string };
  const title = body.title?.trim().slice(0, 120) || 'Live negotiation session';
  const sessionId = crypto.randomUUID();
  const now = Date.now();

  await db.batch([
    db
      .prepare(
        `INSERT INTO live_sessions
         (id, title, mode, active_stage, preparation_status, created_at, updated_at)
         VALUES (?, ?, 'smart', 'prepare', 'unprepared', ?, ?)`,
      )
      .bind(sessionId, title, now, now),
    db
      .prepare(
        `INSERT INTO interaction_events
         (id, session_id, node_id, preparation_run_id, client_event_id,
          event_type, value, sequence, created_at)
         VALUES (?, ?, NULL, NULL, ?, 'session_created', ?, 1, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        sessionId,
        crypto.randomUUID(),
        JSON.stringify({
          message: 'Live session created. Preparation has not started.',
          mode: 'smart',
          activeStage: 'prepare',
        }),
        now,
      ),
  ]);

  await syncLiveSessionFolder(db, files, sessionId).catch(() => undefined);
  return json(await loadLiveSessionSnapshot(db, sessionId), { status: 201 });
}

export async function PATCH(request: Request) {
  const { db, files, runtime } = getBindings();
  const body = (await request.json()) as UpdateBody;
  const sessionId = body.sessionId?.trim();
  if (!sessionId || !body.action) {
    return json(
      { error: 'Session ID and update action are required.' },
      { status: 400 },
    );
  }
  if (
    !['goal', 'link_goals', 'stage', 'mode', 'technique', 'prepare'].includes(
      body.action,
    )
  ) {
    return json({ error: 'Unsupported live session action.' }, { status: 400 });
  }
  if (body.clientEventId && body.clientEventId.length > 160) {
    return json({ error: 'Client event ID is too long.' }, { status: 400 });
  }

  const session = await db
    .prepare(
      `SELECT id, mode, active_stage AS activeStage,
       preparation_status AS preparationStatus,
       current_preparation_run_id AS currentPreparationRunId,
       preparation_started_at AS preparationStartedAt
       FROM live_sessions WHERE id = ? LIMIT 1`,
    )
    .bind(sessionId)
    .first<StoredSession>();
  if (!session)
    return json({ error: 'Live session not found.' }, { status: 404 });

  if (await existingClientEvent(db, sessionId, body.clientEventId)) {
    return json(await loadLiveSessionSnapshot(db, sessionId));
  }

  const now = Date.now();

  if (body.action === 'prepare') {
    if (session.mode !== 'smart') {
      return json(
        { error: 'Return to Smart mode before preparing a negotiation.' },
        { status: 409 },
      );
    }
    const staleBefore = now - 5 * 60_000;
    if (
      session.preparationStatus === 'preparing' &&
      (session.preparationStartedAt || now) >= staleBefore
    ) {
      return json(
        {
          error: 'A negotiation preparation run is already in progress.',
          activeRunId: session.currentPreparationRunId,
        },
        { status: 409, headers: { 'retry-after': '2' } },
      );
    }
    if (
      session.preparationStatus === 'preparing' &&
      session.currentPreparationRunId
    ) {
      await db
        .prepare(
          `UPDATE live_session_preparations
           SET status = 'failed', error = ?, completed_at = ?
           WHERE id = ? AND status = 'preparing'`,
        )
        .bind(
          'The preparation run expired before completion.',
          now,
          session.currentPreparationRunId,
        )
        .run();
    }

    const runId = crypto.randomUUID();
    const claim = await db
      .prepare(
        `UPDATE live_sessions
         SET preparation_status = 'preparing', current_preparation_run_id = ?,
             preparation_run_index = preparation_run_index + 1,
             preparation_started_at = ?, preparation_completed_at = NULL,
             preparation_error = NULL, active_stage = 'prepare', updated_at = ?
         WHERE id = ? AND
           (preparation_status != 'preparing' OR preparation_started_at < ?)
         RETURNING preparation_run_index AS runIndex`,
      )
      .bind(runId, now, now, sessionId, staleBefore)
      .first<{ runIndex: number }>();
    if (!claim) {
      return json(
        { error: 'A negotiation preparation run is already in progress.' },
        { status: 409, headers: { 'retry-after': '2' } },
      );
    }
    const runIndex = Number(claim.runIndex);
    const segmentId = `negotiation-${String(runIndex).padStart(3, '0')}`;
    try {
      await db
        .prepare(
          `INSERT INTO live_session_preparations
           (id, session_id, segment_id, run_index, client_event_id, status,
            fallback_used, document_count, source_character_count,
            context_manifest_json, brief_json, modules_json, source_index_json,
            created_at)
           VALUES (?, ?, ?, ?, ?, 'preparing', 0, 0, 0, '[]', '{}', '{}', '[]', ?)`,
        )
        .bind(
          runId,
          sessionId,
          segmentId,
          runIndex,
          body.clientEventId ?? null,
          now,
        )
        .run();
      await appendInteractionEvent(db, {
        sessionId,
        preparationRunId: runId,
        clientEventId: body.clientEventId,
        eventType: 'negotiation_segment_started',
        value: {
          message: `Negotiation segment ${segmentId} started. Subsequent interaction events belong to this segment.`,
          runId,
          runIndex,
          segmentId,
        },
        createdAt: now,
      });

      const result = await buildNegotiationPreparation(db, runtime, {
        apiUrl: body.apiUrl,
        apiKey: body.apiKey,
        model: body.model,
        workspaceMode: body.workspaceMode,
        workspaceDocuments: body.workspaceDocuments,
      });
      const completedAt = Date.now();
      const statements = preparedNodeStatements(db, {
        sessionId,
        runId,
        runIndex,
        result,
        now: completedAt,
      });
      const structured = await adaptPreparedNegotiation({
        caseId: runId,
        sessionId,
        brief: result.brief,
        documents: result.corpus.documents,
        model: result.model,
      });
      await db.batch([
        ...statements,
        db
          .prepare(
            'INSERT INTO session_assistant_graphs (preparation_run_id, graph_json) VALUES (?, ?)',
          )
          .bind(runId, JSON.stringify(structured)),
        db
          .prepare(
            `UPDATE live_session_preparations
             SET status = 'prepared', model = ?, fallback_used = ?,
                 document_count = ?, source_character_count = ?,
                 context_manifest_json = ?, brief_json = ?, modules_json = ?,
                 source_index_json = ?, error = NULL, completed_at = ?
             WHERE id = ?`,
          )
          .bind(
            result.model,
            result.fallbackUsed ? 1 : 0,
            result.corpus.documents.length,
            result.corpus.sourceCharacterCount,
            JSON.stringify(result.corpus.manifest),
            JSON.stringify(result.brief),
            JSON.stringify(result.modules),
            JSON.stringify(result.sources),
            completedAt,
            runId,
          ),
        db
          .prepare(
            `UPDATE live_sessions
             SET preparation_status = 'prepared', preparation_completed_at = ?,
                 preparation_error = NULL, updated_at = ?
             WHERE id = ? AND current_preparation_run_id = ?`,
          )
          .bind(completedAt, completedAt, sessionId, runId),
      ]);
      await appendInteractionEvent(db, {
        sessionId,
        preparationRunId: runId,
        clientEventId: body.clientEventId
          ? `${body.clientEventId}:prepared`
          : undefined,
        eventType: 'negotiation_prepared',
        value: {
          message: `Negotiation segment ${segmentId} is ready.`,
          runId,
          runIndex,
          segmentId,
          documentCount: result.corpus.documents.length,
          sourceCharacterCount: result.corpus.sourceCharacterCount,
          batchCount: result.corpus.batches.length,
          visibilityGroups: Object.fromEntries(
            (['public', 'only_me'] as const).map((visibility) => [
              visibility,
              {
                documentCount: result.corpus.documents.filter(
                  (document) => document.visibility === visibility,
                ).length,
                sourceCharacterCount: result.corpus.documents
                  .filter((document) => document.visibility === visibility)
                  .reduce(
                    (total, document) => total + document.extractedText.length,
                    0,
                  ),
                batchCount:
                  result.corpus.batchesByVisibility[visibility].length,
              },
            ]),
          ),
          model: result.model,
          fallbackUsed: result.fallbackUsed,
          promptVersion: result.promptVersion,
          workspaceMode: body.workspaceMode === 'local' ? 'local' : 'cloud',
        },
        createdAt: completedAt,
      });
      await syncLiveSessionFolder(db, files, sessionId).catch(() => undefined);
      return json(await loadLiveSessionSnapshot(db, sessionId));
    } catch (error) {
      const failedAt = Date.now();
      const message = safePreparationError(error);
      await db.batch([
        db
          .prepare(
            `UPDATE live_session_preparations
             SET status = 'failed', error = ?, completed_at = ? WHERE id = ?`,
          )
          .bind(message, failedAt, runId),
        db
          .prepare(
            `UPDATE live_sessions
             SET preparation_status = 'failed', preparation_completed_at = ?,
                 preparation_error = ?, updated_at = ?
             WHERE id = ? AND current_preparation_run_id = ?`,
          )
          .bind(failedAt, message, failedAt, sessionId, runId),
      ]);
      await appendInteractionEvent(db, {
        sessionId,
        preparationRunId: runId,
        clientEventId: body.clientEventId
          ? `${body.clientEventId}:failed`
          : undefined,
        eventType: 'negotiation_preparation_failed',
        value: { message, runId, runIndex, segmentId },
        createdAt: failedAt,
      });
      await syncLiveSessionFolder(db, files, sessionId).catch(() => undefined);
      return json(
        { error: message },
        {
          status:
            error instanceof PreparationScopeError ||
            error instanceof LlmConfigError
              ? error.statusCode
              : 502,
        },
      );
    }
  }

  if (
    ['goal', 'link_goals', 'stage', 'technique'].includes(body.action) &&
    session.preparationStatus !== 'prepared'
  ) {
    return json(
      {
        error:
          'Prepare the negotiation before interacting with session content.',
      },
      { status: 409 },
    );
  }

  if (body.action === 'link_goals') {
    try {
      const snapshot = await loadLiveSessionSnapshot(db, sessionId);
      if (!snapshot)
        return json({ error: 'Session not found.' }, { status: 404 });
      const goals = snapshot.nodes.filter((node) => node.kind === 'goal');
      if (!goals.length || !snapshot.assistantGraph)
        return json(
          { error: 'No prepared goals or topics are available to link.' },
          { status: 422 },
        );
      if (
        goals.every(
          (goal) =>
            Array.isArray(goal.metadata.topicIds) &&
            typeof goal.metadata.shortLabel === 'string' &&
            goal.metadata.shortLabel.trim() &&
            goal.metadata.shortLabel.length <= 32,
        )
      )
        return json(snapshot);
      const config = resolveLlmConfig(body, runtime);
      if (!config)
        return json(
          { error: 'Configure a model before analyzing goal links.' },
          { status: 422 },
        );
      const links = await linkNegotiationGoals(
        config,
        goals,
        snapshot.assistantGraph.graph,
        snapshot.preparationRun?.brief ?? null,
      );
      const current = await db
        .prepare(
          'SELECT current_preparation_run_id AS runId, preparation_status AS status FROM live_sessions WHERE id = ?',
        )
        .bind(sessionId)
        .first<{ runId: string; status: string }>();
      if (
        current?.runId !== session.currentPreparationRunId ||
        current.status !== 'prepared'
      )
        return json(
          { error: 'The preparation has changed. Refresh and try again.' },
          { status: 409 },
        );
      await db.batch(
        links.map((link) =>
          db
            .prepare(
              "UPDATE interaction_nodes SET metadata_json = json_set(metadata_json, '$.topicIds', json(?), '$.topicLinkModel', ?, '$.shortLabel', ?), updated_at = ? WHERE id = ? AND session_id = ? AND preparation_run_id = ?",
            )
            .bind(
              JSON.stringify(link.topicIds),
              config.model,
              link.shortLabel.trim(),
              Date.now(),
              link.goalId,
              sessionId,
              session.currentPreparationRunId,
            ),
        ),
      );
      await appendInteractionEvent(db, {
        sessionId,
        preparationRunId: session.currentPreparationRunId,
        clientEventId: body.clientEventId,
        eventType: 'goal_topics_linked',
        value: { links, model: config.model },
        createdAt: Date.now(),
      });
    } catch (error) {
      return json(
        { error: safePreparationError(error) },
        { status: error instanceof LlmConfigError ? error.statusCode : 502 },
      );
    }
  } else if (body.action === 'goal') {
    if (!body.nodeId || typeof body.checked !== 'boolean') {
      return json(
        { error: 'A goal node and checked state are required.' },
        { status: 400 },
      );
    }
    const node = await db
      .prepare(
        `SELECT id, kind, path,
         preparation_run_id AS preparationRunId, metadata_json AS metadataJson
         FROM interaction_nodes
         WHERE id = ? AND session_id = ? AND preparation_run_id = ? LIMIT 1`,
      )
      .bind(body.nodeId, sessionId, session.currentPreparationRunId || '')
      .first<StoredNode>();
    if (!node || node.kind !== 'goal') {
      return json({ error: 'Goal node not found.' }, { status: 404 });
    }
    let outcome: string;
    try {
      outcome = goalResult(body.outcome, body.checked);
    } catch (error) {
      return json({ error: (error as Error).message }, { status: 400 });
    }
    const metadata = {
      ...safeMetadata(node.metadataJson),
      checked: body.checked,
      outcome,
      outcomeRecordedAt: body.checked ? now : null,
    };
    await db
      .prepare(
        "UPDATE interaction_nodes SET metadata_json = json_set(metadata_json, '$.checked', json(?), '$.outcome', ?, '$.outcomeRecordedAt', json(?)), updated_at = ? WHERE id = ?",
      )
      .bind(
        JSON.stringify(metadata.checked),
        outcome,
        JSON.stringify(metadata.outcomeRecordedAt),
        now,
        node.id,
      )
      .run();
    await appendInteractionEvent(db, {
      sessionId,
      nodeId: node.id,
      preparationRunId: node.preparationRunId,
      clientEventId: body.clientEventId,
      eventType: body.checked ? 'goal_result_recorded' : 'goal_reopened',
      value: {
        checked: body.checked,
        outcome,
        path: node.path,
        preparationRunId: node.preparationRunId,
      },
      createdAt: now,
    });
  } else if (body.action === 'stage') {
    const stage = PROCESS_STAGES.find((item) => item.id === body.stageId);
    if (!stage)
      return json(
        { error: 'Select a valid negotiation stage.' },
        { status: 400 },
      );
    const stageNode = await db
      .prepare(
        `SELECT id FROM interaction_nodes
         WHERE session_id = ? AND preparation_run_id = ?
         AND kind = 'process' AND json_extract(metadata_json, '$.stageId') = ?
         LIMIT 1`,
      )
      .bind(sessionId, session.currentPreparationRunId || '', stage.id)
      .first<{ id: string }>();
    await db
      .prepare(
        'UPDATE live_sessions SET active_stage = ?, updated_at = ? WHERE id = ?',
      )
      .bind(stage.id, now, sessionId)
      .run();
    await appendInteractionEvent(db, {
      sessionId,
      nodeId: stageNode?.id,
      preparationRunId: session.currentPreparationRunId,
      clientEventId: body.clientEventId,
      eventType: 'agenda_navigated',
      value: {
        from: session.activeStage,
        to: stage.id,
        preparationRunId: session.currentPreparationRunId,
      },
      createdAt: now,
    });
  } else if (body.action === 'mode') {
    if (!body.mode || !['smart', 'professional'].includes(body.mode)) {
      return json(
        { error: 'Select Smart or Professional mode.' },
        { status: 400 },
      );
    }
    await db
      .prepare('UPDATE live_sessions SET mode = ?, updated_at = ? WHERE id = ?')
      .bind(body.mode, now, sessionId)
      .run();
    await appendInteractionEvent(db, {
      sessionId,
      preparationRunId: session.currentPreparationRunId,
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
             WHERE session_id = ? AND preparation_run_id = ?
             AND kind = 'technique_summary'
             AND json_extract(metadata_json, '$.techniqueId') = ? LIMIT 1`,
          )
          .bind(sessionId, session.currentPreparationRunId || '', techniqueId)
          .first<{ id: string }>()
      : null;
    if (techniqueId && !techniqueNode) {
      return json({ error: 'Technique not found.' }, { status: 404 });
    }
    await appendInteractionEvent(db, {
      sessionId,
      nodeId: techniqueNode?.id,
      preparationRunId: session.currentPreparationRunId,
      clientEventId: body.clientEventId,
      eventType: techniqueId ? 'technique_opened' : 'technique_closed',
      value: { techniqueId, preparationRunId: session.currentPreparationRunId },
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
