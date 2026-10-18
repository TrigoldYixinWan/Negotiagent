import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

// Seed ONLY a newly created, explicitly synthetic local session. No model calls.
const origin = 'http://localhost:3000';
async function request(method, body, query = '') {
  const response = await fetch(`${origin}/api/live-session${query}`, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, data: await response.json() };
}
const created = await request('POST', {
  title: '[synthetic] Goal result persistence smoke',
});
assert.equal(created.status, 201);
const sessionId = created.data.session.id;
const runId = randomUUID(),
  nodeId = randomUUID();
const directory = '.wrangler/state/v3/d1/miniflare-D1DatabaseObject';
const files = (await readdir(directory)).filter(
  (name) => name.endsWith('.sqlite') && name !== 'metadata.sqlite',
);
assert.equal(files.length, 1, 'Expected one local application database');
const db = new DatabaseSync(`${directory}/${files[0]}`);
const now = Date.now();
try {
  db.prepare(
    "UPDATE live_sessions SET preparation_status='prepared', current_preparation_run_id=? WHERE id=?",
  ).run(runId, sessionId);
  db.prepare(
    'INSERT INTO interaction_nodes (id,session_id,lane,kind,node_key,path,position,content,metadata_json,created_at,updated_at,preparation_run_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
  ).run(
    nodeId,
    sessionId,
    'preparation',
    'goal',
    `synthetic-${nodeId}`,
    'goals.synthetic',
    0,
    'Synthetic delivery goal',
    JSON.stringify({ checked: false, topicIds: ['synthetic-topic'] }),
    now,
    now,
    runId,
  );
} finally {
  db.close();
}
const patch = (body) =>
  request('PATCH', {
    sessionId,
    action: 'goal',
    nodeId,
    clientEventId: randomUUID(),
    ...body,
  });
const get = () => request('GET', null, `?sessionId=${sessionId}`);
assert.equal((await patch({ checked: true, outcome: ' ' })).status, 400);
assert.equal(
  (
    await patch({
      checked: true,
      outcome: 'Synthetic result: agreed delivery date.',
    })
  ).status,
  200,
);
let snapshot = (await get()).data;
let goal = snapshot.nodes.find((n) => n.id === nodeId);
assert.equal(goal.metadata.checked, true);
assert.equal(goal.metadata.outcome, 'Synthetic result: agreed delivery date.');
assert.deepEqual(goal.metadata.topicIds, ['synthetic-topic']);
assert.ok(goal.metadata.outcomeRecordedAt);
assert.equal(
  (await patch({ nodeId: randomUUID(), checked: true, outcome: 'Synthetic' }))
    .status,
  404,
);
assert.equal((await patch({ checked: false })).status, 200);
snapshot = (await get()).data;
goal = snapshot.nodes.find((n) => n.id === nodeId);
assert.equal(goal.metadata.checked, false);
assert.equal(goal.metadata.outcome, '');
assert.deepEqual(goal.metadata.topicIds, ['synthetic-topic']);
assert.ok(
  snapshot.events.some((event) => event.eventType === 'goal_result_recorded'),
);
assert.ok(snapshot.events.some((event) => event.eventType === 'goal_reopened'));
console.log(
  JSON.stringify({
    status: 'passed',
    sessionId,
    persistence: true,
    reopen: true,
    linksPreserved: true,
  }),
);
