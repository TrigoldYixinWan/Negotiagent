import test from 'node:test';
import assert from 'node:assert/strict';
import {
  prepareCriticPilot,
  renderCriticPilotAnnotation,
} from '../dialectical-pipeline/pilot/prepare-critic.mjs';

const splitPlan = {
  schemaVersion: 'negotiation-pilot-family-splits-1',
  sandboxFamilySplits: {
    train: 'preference_train',
    validation: 'critic_validation',
    dev: 'sandbox_dev',
    test: 'final_test',
  },
};
const timestamp = '2026-11-29T18:00:00.000Z';

const input = {
  cases: Object.keys(splitPlan.sandboxFamilySplits).map((familyId) => ({
    query: 'Prepare for a delivery discussion.',
    futureTranscript: 'NEVER_EXPOSE_TRANSCRIPT',
    snapshot: {
      caseId: `${familyId}-case`,
      familyId,
      snapshotId: `${familyId}-before`,
      roleId: 'party-a',
      asOfTurn: 4,
      documents: [
        {
          id: 'terms',
          text: '😀 The delivery is conditional. Hidden turn.',
          roleIds: ['party-a'],
          availableFromTurn: 1,
          passages: [
            { id: 'visible', start: 0, end: 30, turn: 1 },
            { id: 'future', start: 31, end: 43, turn: 6 },
          ],
        },
        {
          id: 'restricted',
          text: 'Further secrets.',
          roleIds: ['party-b'],
          availableFromTurn: 1,
        },
      ],
    },
  })),
};

function alternatives({ stage, context }) {
  if (stage === 'D2T') {
    return {
      A: {
        stage,
        topics: [
          {
            id: 'a',
            label: 'Delivery date',
            description: 'The date for delivery.',
            documentIds: ['terms'],
          },
        ],
      },
      B: {
        stage,
        topics: [
          {
            id: 'b',
            label: 'Delivery condition',
            description: 'The conditions for delivery.',
            documentIds: ['terms'],
          },
        ],
      },
    };
  }
  if (stage === 'T2A') {
    const argument = (id, claim) => ({
      id,
      claim,
      outline: claim,
      topicIds: [context.topic.id],
      premises: [],
      assumptions: [],
      qualifiers: ['Subject to confirmation'],
      stance: 'conditional',
      relation: 'claim',
      opponentScenarioIds: [],
      evidenceIds: [],
    });
    return {
      A: {
        stage,
        arguments: [
          argument('a', 'Check the condition before confirming delivery.'),
        ],
      },
      B: {
        stage,
        arguments: [
          argument(
            'b',
            'Check whether the condition bars delivery altogether.',
          ),
        ],
      },
    };
  }
  const evidence = {
    id: 'a',
    documentId: 'terms',
    chunkId: 'visible',
    quote: 'The delivery is conditional.',
    start: 2,
    end: 30,
    targetArgumentId: context.argument.id,
    relation: 'qualifies',
    explanation: 'Shows that confirmation is conditional.',
  };
  return {
    A: { stage, evidence: [evidence] },
    B: {
      stage,
      evidence: [
        {
          ...evidence,
          id: 'b',
          relation: 'context',
          explanation: 'Supplies background wording.',
        },
      ],
    },
  };
}

test('the first Critic batch includes exactly the eligible families and three unlabeled stages', async () => {
  let calls = 0;
  const model = {
    identifier: 'offline-adapter',
    async complete(request) {
      if (!calls++) throw new SyntaxError('Mock malformed JSON');
      assert.equal(request.operation, 'candidate_generator');
      assert.deepEqual(request.input.context.snapshot.dialoguePrefix, []);
      assert.equal(request.input.context.snapshot.chunks.length, 1);
      assert.doesNotMatch(
        JSON.stringify(request.input),
        /NEVER_EXPOSE_TRANSCRIPT|Hidden turn|Further secrets/,
      );
      return alternatives(request.input);
    },
  };
  const pack = await prepareCriticPilot({ input, splitPlan, model, timestamp });
  assert.equal(calls, 7);
  assert.equal(pack.dataset.entries.length, 4);
  assert.equal(pack.tasks.length, 6);
  assert.deepEqual(
    pack.cases.map(({ caseId }) => caseId),
    ['train-case', 'validation-case'],
  );
  assert.deepEqual(
    pack.tasks.map(({ stage }) => stage),
    ['D2T', 'T2A', 'A2E', 'D2T', 'T2A', 'A2E'],
  );
  assert.ok(pack.tasks.every((task) => !Object.hasOwn(task, 'choice')));
  const evidence = pack.tasks[2].candidates.A.evidence[0];
  assert.equal(evidence.start, 3);
  assert.equal(
    evidence.quote,
    pack.tasks[2].context.snapshot.chunks[0].text.slice(
      evidence.start,
      evidence.end,
    ),
  );
  const annotation = renderCriticPilotAnnotation(pack);
  assert.match(annotation, /Choice ______/);
  assert.doesNotMatch(
    annotation,
    /dev-case|test-case|NEVER_EXPOSE_TRANSCRIPT|Hidden turn|Further secrets/,
  );
});

test('a failed candidate leaves an auditable pending stage and does not abort another family', async () => {
  const model = {
    identifier: 'offline-adapter',
    async complete({ input: request }) {
      const pair = alternatives(request);
      if (
        request.stage === 'A2E' &&
        request.context.snapshot.scenarioId === 'train'
      )
        pair.A.evidence[0].quote = 'Invented text';
      return pair;
    },
  };
  const pack = await prepareCriticPilot({
    input,
    splitPlan,
    model,
    timestamp,
    attempts: 1,
  });
  assert.equal(pack.tasks.length, 5);
  assert.equal(pack.cases[0].failure.stage, 'A2E');
  assert.equal(pack.cases[0].taskIds.length, 2);
  assert.equal(pack.cases[1].failure, undefined);
  await assert.rejects(
    () =>
      prepareCriticPilot({
        input,
        splitPlan,
        model,
        timestamp,
        families: ['test'],
      }),
    /only preference_train or critic_validation/,
  );
});
