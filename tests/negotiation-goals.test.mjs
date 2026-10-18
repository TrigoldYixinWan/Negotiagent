import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  cacheDir: 'node_modules/.vite-goal-tests',
  appType: 'custom',
  server: { middlewareMode: true, hmr: false },
});
const { validateGoalLinks, goalResult, linkNegotiationGoals } =
  await server.ssrLoadModule('/lib/negotiation-goals.ts');
after(() => server.close());

void test('mapping requires every goal exactly once and only real, distinct topics', () => {
  const valid = {
    links: [
      {
        goalId: 'g1',
        shortLabel: 'Agree delivery date',
        topicIds: ['t1', 't2'],
      },
      { goalId: 'g2', shortLabel: 'Secure payment', topicIds: [] },
    ],
  };
  assert.equal(validateGoalLinks(valid, ['g1', 'g2'], ['t1', 't2']), null);
  for (const links of [
    [],
    [valid.links[0], valid.links[0]],
    [{ goalId: 'unknown', topicIds: [] }, valid.links[1]],
    [
      {
        goalId: 'g1',
        shortLabel: 'Agree delivery date',
        topicIds: ['missing'],
      },
      valid.links[1],
    ],
    [
      {
        goalId: 'g1',
        shortLabel: 'Agree delivery date',
        topicIds: ['t1', 't1'],
      },
      valid.links[1],
    ],
  ]) {
    assert.equal(
      typeof validateGoalLinks({ links }, ['g1', 'g2'], ['t1', 't2']),
      'string',
    );
  }
});

void test('completion requires a real result, reopening clears it', () => {
  assert.equal(
    goalResult('  Agreed on delivery date.  ', true),
    'Agreed on delivery date.',
  );
  for (const value of ['', '  ', null, 42, 'x'.repeat(4001)])
    assert.throws(() => goalResult(value, true));
  assert.equal(goalResult('Previous result', false), '');
});

void test('goal summaries must be present and concise', () => {
  for (const shortLabel of [undefined, '', '  ', 17, 'x'.repeat(33)]) {
    assert.equal(
      typeof validateGoalLinks(
        { links: [{ goalId: 'g1', topicIds: [], shortLabel }] },
        ['g1'],
        [],
      ),
      'string',
    );
  }
});

void test('model mapping uses scenario context and supplied IDs', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (_url, options) => {
    const request = JSON.parse(options.body);
    const input = JSON.parse(request.messages[1].content);
    assert.equal(input.brief.scenario, 'Synthetic negotiation');
    assert.deepEqual(input.goals, [{ id: 'g1', goal: 'Agree delivery date' }]);
    return Response.json({
      choices: [
        {
          finish_reason: 'stop',
          message: {
            content: JSON.stringify({
              links: [
                {
                  goalId: 'g1',
                  shortLabel: 'Agree delivery date',
                  topicIds: ['t1'],
                },
              ],
            }),
          },
        },
      ],
    });
  };
  try {
    const links = await linkNegotiationGoals(
      {
        apiUrl: 'https://example.com/v1/chat/completions',
        apiKey: 'synthetic',
        model: 'mock',
      },
      [{ id: 'g1', content: 'Agree delivery date' }],
      { topics: [{ id: 't1', label: 'Delivery', description: 'Schedule' }] },
      { scenario: 'Synthetic negotiation' },
    );
    assert.deepEqual(links, [
      { goalId: 'g1', shortLabel: 'Agree delivery date', topicIds: ['t1'] },
    ]);
  } finally {
    globalThis.fetch = original;
  }
});
