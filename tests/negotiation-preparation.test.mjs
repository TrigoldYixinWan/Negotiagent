import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  cacheDir: 'node_modules/.vite-preparation-tests',
  appType: 'custom',
  server: { middlewareMode: true, hmr: false },
});
const { buildNegotiationPreparation } = await server.ssrLoadModule(
  '/lib/negotiation-preparation.ts',
);
const { legacyAgenda } = await server.ssrLoadModule('/lib/prepared-graph.ts');
after(() => server.close());

function response(value) {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content: JSON.stringify(value) } }],
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

function moduleItems(module) {
  const ids = {
    process: ['prepare', 'open', 'explore', 'package', 'close'],
    agenda: ['opening', 'exchange', 'design', 'decision'],
    goals: ['authority', 'interests', 'limits', 'options', 'record'],
    techniques: ['questions', 'label', 'trade', 'summary'],
  }[module];
  return {
    items: ids.map((id) => ({
      id,
      label: id,
      time: '00:10',
      sentences:
        module === 'techniques'
          ? ['Prioritize water delivery.', 'Ask for a conditional schedule.']
          : ['Prioritize water delivery before discussing price.'],
      sourceNumbers: [1],
    })),
  };
}

for (const retryAgenda of [false, true]) {
  void test(`preparation keeps corpora separate and fills modules (agenda shape retry: ${retryAgenda})`, async () => {
    const originalFetch = globalThis.fetch;
    const calls = [];
    let agendaAttempts = 0;
    globalThis.fetch = async (_url, options) => {
      const request = JSON.parse(options.body);
      assert.deepEqual(request.response_format, { type: 'json_object' });
      const system = request.messages[0].content;
      const user = request.messages[1].content;
      calls.push({ system, user });
      if (system.includes('Analyze only the PUBLIC')) {
        assert.match(user, /PUBLIC_START/);
        assert.match(user, /PUBLIC_END/);
        assert.doesNotMatch(user, /SECRET_OWNER/);
        return response({
          facts: ['Camp needs water delivery [public-1]'],
          issues: ['Water delivery [public-1]'],
        });
      }
      if (system.includes('Analyze only the ONLY ME')) {
        assert.match(user, /SECRET_OWNER/);
        assert.doesNotMatch(user, /PUBLIC_START/);
        return response({
          ownerPosition: ['Protect minimum supply [private-1]'],
          objectives: ['Secure water delivery [private-1]'],
        });
      }
      if (system.includes('Combine EVERY supplied PUBLIC')) {
        assert.doesNotMatch(user, /SECRET_OWNER/);
        return response({
          facts: ['Camp needs water delivery [public-1]'],
          issues: ['Water delivery [public-1]'],
        });
      }
      if (system.includes('Combine EVERY supplied ONLY ME')) {
        assert.match(user, /Camp needs water delivery/);
        return response({
          ownerPosition: ['Protect minimum supply [private-1]'],
          objectives: ['Secure water delivery [private-1]'],
        });
      }
      if (system.includes('You are the coordinator')) {
        assert.match(user, /Camp needs water delivery/);
        assert.match(user, /Protect minimum supply/);
        return response({
          executiveSummary: ['Water delivery is the lead negotiation issue.'],
          publicSituation: ['The camp needs water delivery.'],
          ownerPosition: ['Protect minimum supply.'],
          disclosureBoundaries: ['Do not disclose the private minimum.'],
          issuePlan: [
            {
              issue: 'Water delivery',
              priority: 1,
              publicBasis: 'Camp needs water [public-1]',
              ownerGoal: 'Protect minimum supply [private-1]',
              stage: 'prepare',
              nextAction: 'Confirm delivery capacity.',
              disclosure: 'Keep the private minimum internal.',
            },
          ],
        });
      }
      for (const moduleName of ['process', 'agenda', 'goals', 'techniques']) {
        if (system.includes(`You are the ${moduleName} specialist`)) {
          assert.match(user, /Water delivery/);
          if (moduleName === 'agenda' && retryAgenda) {
            agendaAttempts++;
            if (agendaAttempts === 1) {
              const invalid = moduleItems(moduleName);
              invalid.items[0].sentences = 'Incorrect scalar sentence';
              return response(invalid);
            }
            assert.match(system, /sentences must be an array/);
          }
          return response(moduleItems(moduleName));
        }
      }
      throw new Error(`Unexpected model stage: ${system}`);
    };

    try {
      const publicText = `PUBLIC_START ${'x'.repeat(12_100)} PUBLIC_END`;
      const result = await buildNegotiationPreparation(
        {},
        {},
        {
          workspaceMode: 'local',
          workspaceDocuments: [
            {
              id: 'public-1',
              name: 'Public record.txt',
              visibility: 'public',
              extractedText: publicText,
              updatedAt: 1,
            },
            {
              id: 'private-1',
              name: 'Owner notes.txt',
              visibility: 'only_me',
              extractedText: 'SECRET_OWNER minimum supply',
              updatedAt: 2,
            },
          ],
          apiUrl: 'http://localhost:9999/chat',
          apiKey: 'test-key',
          model: 'mock',
        },
      );
      assert.equal(
        result.corpus.sourceCharacterCount,
        publicText.length + 'SECRET_OWNER minimum supply'.length,
      );
      assert.equal(result.corpus.batchesByVisibility.public.length, 1);
      assert.equal(result.corpus.batchesByVisibility.only_me.length, 1);
      assert.equal(
        result.corpus.manifest.find((item) => item.id === 'public-1')
          .processedCharacters,
        publicText.length,
      );
      assert.equal(result.brief.issuePlan[0].issue, 'Water delivery');
      assert.match(result.modules.process[0].sentences[0], /water delivery/i);
      assert.match(result.modules.goals[0].sentences[0], /water delivery/i);
      assert.equal(result.fallbackUsed, false);
      assert.equal(calls.length, retryAgenda ? 10 : 9);
      if (retryAgenda) assert.equal(agendaAttempts, 2);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
}

void test('preparation fails clearly when no LLM is configured', async () => {
  await assert.rejects(
    buildNegotiationPreparation(
      {},
      {},
      {
        workspaceMode: 'local',
        workspaceDocuments: [
          {
            id: 'public-1',
            name: 'Public record.txt',
            visibility: 'public',
            extractedText: 'A concrete negotiation issue.',
            updatedAt: 1,
          },
        ],
      },
    ),
    /Configure the Live Session LLM API/,
  );
});

void test('agenda tolerates empty payloads persisted for preparing and failed runs', () => {
  assert.deepEqual(legacyAgenda({}, {}), []);
  assert.deepEqual(legacyAgenda(null, null), []);
  assert.deepEqual(legacyAgenda(undefined, undefined), []);
  assert.deepEqual(legacyAgenda({ issuePlan: null }, { agenda: null }), []);
  assert.deepEqual(legacyAgenda({ issuePlan: {} }, { agenda: {} }), []);
});

void test('legacy preparations without issuePlan retain their stored agenda', () => {
  const modules = {
    agenda: [
      {
        id: 'delivery',
        label: 'Delivery timing',
        sentences: ['Confirm the delivery date.'],
      },
    ],
  };
  const expected = [
    {
      id: 'delivery',
      topic: 'Delivery timing',
      arguments: [{ id: 'delivery-0', outline: 'Confirm the delivery date.' }],
    },
  ];
  assert.deepEqual(
    legacyAgenda({ executiveSummary: ['Legacy brief.'] }, modules),
    expected,
  );
  assert.deepEqual(legacyAgenda({ issuePlan: [] }, modules), expected);
});

void test('current preparations prefer issuePlan and preserve private argument labels', () => {
  const brief = {
    issuePlan: [
      {
        issue: 'Delivery timing',
        nextAction: 'Confirm the delivery date.',
        ownerGoal: '',
      },
      {
        issue: 'Price limit',
        nextAction: 'Keep the internal budget private.',
        ownerGoal: 'Stay within budget.',
      },
    ],
  };
  assert.deepEqual(legacyAgenda(brief, { agenda: [] }), [
    {
      id: 'legacy-issue-0',
      topic: 'Delivery timing',
      arguments: [
        { id: 'legacy-argument-0', outline: 'Confirm the delivery date.' },
      ],
    },
    {
      id: 'legacy-issue-1',
      topic: 'Price limit',
      arguments: [
        {
          id: 'legacy-argument-1',
          outline: 'Internal — Keep the internal budget private.',
        },
      ],
    },
  ]);
});
