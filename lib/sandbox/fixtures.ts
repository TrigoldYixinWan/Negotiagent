import {
  contentHash,
  createCaseSnapshot,
  object,
  parseSnapshot,
  type AssistantGraph,
  type CaseSnapshot,
  type MappingGraph,
} from '../negotiation-graph';
import { DEMO_CONFIG } from './config';
import { MockModelAdapter, type ModelRequest } from './model';
import { createPreferenceRecord, generatePreferenceTask } from './preferences';
import { ASSISTANT_SKILL_VERSION } from './prompts';
import type {
  DatasetSplitManifest,
  MappingCandidate,
  PreferenceRecord,
  StoredCase,
} from './types';

export const FIXTURE_TIMESTAMP = '2026-01-01T00:00:00.000Z';
export const FIXTURE_CASE_ID = 'synthetic-water-dev';

async function makeCase(
  id: string,
  split: StoredCase['split'],
  amount: number,
  price: number,
): Promise<StoredCase> {
  const sources = [
    {
      id: `${id}-supply`,
      name: 'Shared supply terms.txt',
      visibility: 'public' as const,
      text: `Delivery timing: The supplier can deliver ${amount} water kits by Friday.`,
    },
    {
      id: `${id}-mandate`,
      name: 'Owner mandate.txt',
      visibility: 'only_me' as const,
      text: `Price limit: The buyer can pay at most ${price} dollars for the water kits.`,
    },
    {
      id: `${id}-options`,
      name: 'Transport options.txt',
      visibility: 'public' as const,
      text: 'Delivery timing may shift to Thursday if transport is confirmed.',
    },
  ];
  const documents = await Promise.all(
    sources.map(async (s) => ({
      id: s.id,
      name: s.name,
      visibility: s.visibility,
      availableAtTurn: 0,
      contentHash: await contentHash(s.text),
    })),
  );
  const chunks = sources.map((s) => ({
    id: `${s.id}:0`,
    documentId: s.id,
    position: 0,
    text: s.text,
  }));
  const { snapshot, futureTurns } = createCaseSnapshot({
    caseId: id,
    scenarioId: `scenario-${id}`,
    sessionId: `session-${id}`,
    version: 'synthetic-v1',
    asOfTurn: 1,
    documents,
    chunks,
    dialogue: [
      {
        index: 0,
        role: 'user',
        text: 'Prepare the delivery and price agenda from the available documents.',
      },
      {
        index: 1,
        role: 'counterparty',
        text: 'We can discuss transport options and the total price.',
      },
      {
        index: 2,
        role: 'counterparty',
        text: `FUTURE_ONLY_${id}: We will accept a different price tomorrow.`,
      },
    ],
  });
  return { snapshot, futureTurns, split };
}

// A transparent synthetic responder, not a learned evaluator or a negotiation quality metric.
export function syntheticGraph(snapshot: CaseSnapshot): MappingGraph {
  const [supply, mandate, options] = snapshot.chunks;
  if (!supply || !mandate || !options)
    throw new Error('Mock fixtures require the three synthetic source chunks.');
  const topics = [
    {
      id: 'delivery',
      label: 'Delivery timing',
      description:
        'Agree on the delivery commitment and transport contingency.',
      documentIds: [supply.documentId, options.documentId],
    },
    {
      id: 'price',
      label: 'Price limit',
      description: 'Respect the owner mandate when considering total price.',
      documentIds: [mandate.documentId],
    },
  ];
  const argumentsList = [
    {
      id: 'delivery-claim',
      topicIds: ['delivery'],
      outline: 'Confirm the documented Friday delivery commitment.',
      claim: supply.text,
      premises: [],
      assumptions: [],
      qualifiers: [],
      stance: 'support' as const,
      relation: 'claim' as const,
      opponentScenarioIds: ['transport-risk'],
      evidenceIds: ['supply-evidence'],
    },
    {
      id: 'price-claim',
      topicIds: ['price'],
      outline: 'Internal — Keep the total price within the owner’s mandate.',
      claim: mandate.text,
      premises: [],
      assumptions: [],
      qualifiers: [],
      stance: 'support' as const,
      relation: 'claim' as const,
      opponentScenarioIds: [],
      evidenceIds: ['mandate-evidence'],
    },
    {
      id: 'contingency',
      topicIds: ['delivery'],
      outline:
        'Make an earlier delivery conditional on transport confirmation.',
      claim: options.text,
      premises: [],
      assumptions: [],
      qualifiers: [],
      stance: 'conditional' as const,
      relation: 'concession' as const,
      opponentScenarioIds: ['transport-risk'],
      evidenceIds: ['options-evidence'],
    },
  ];
  const evidence = [supply, mandate, options].map((c, i) => ({
    id: ['supply-evidence', 'mandate-evidence', 'options-evidence'][i],
    documentId: c.documentId,
    chunkId: c.id,
    quote: c.text,
    start: 0,
    end: c.text.length,
    targetArgumentId: argumentsList[i].id,
    relation: i === 2 ? ('qualifies' as const) : ('supports' as const),
    explanation:
      'The exact source states the corresponding constraint or conditional commitment.',
  }));
  return {
    documents: structuredClone(snapshot.documents),
    topics,
    arguments: argumentsList,
    evidence,
    opponentScenarios: [
      {
        id: 'transport-risk',
        topicIds: ['delivery'],
        position: 'The supplier may need to verify transport availability.',
        assumptions: [
          'Transport capacity has not been independently confirmed.',
        ],
      },
    ],
    argumentRelations: [
      { from: 'contingency', to: 'delivery-claim', relation: 'depends_on' },
    ],
  };
}

export function flawedGraph(snapshot: CaseSnapshot): MappingGraph {
  const g = syntheticGraph(snapshot);
  g.topics = [g.topics[0], { ...g.topics[0], id: 'delivery-duplicate' }];
  g.arguments[1].topicIds = ['delivery'];
  g.arguments[1].stance = 'oppose';
  g.arguments[1].claim = 'The buyer should pay 90000 dollars without a limit.';
  g.evidence[0].quote = 'The supplier guarantees 900 kits tomorrow.';
  g.evidence[1].documentId = 'fabricated-source';
  return g;
}
function criterion(node: { id: string }, snapshot: CaseSnapshot) {
  return {
    nodeId: node.id,
    acceptableAlternatives: [],
    required: true,
    importance: 1,
    provenance: {
      source: 'fixture',
      documentIds: snapshot.documents.map((d) => d.id),
      chunkIds: snapshot.chunks.map((c) => c.id),
    },
  };
}
export function mockReferenceOutput(snapshot: CaseSnapshot) {
  const graph = syntheticGraph(snapshot);
  return {
    graph,
    topics: graph.topics.map((t) => ({
      ...criterion(t, snapshot),
      acceptableAlternatives: [
        {
          ...t,
          label: t.id === 'delivery' ? 'Shipment schedule' : 'Cost limit',
        },
      ],
    })),
    arguments: graph.arguments.map((a) => criterion(a, snapshot)),
    evidence: graph.evidence.map((e) => criterion(e, snapshot)),
  };
}
export function createMockModel(variant: 'good' | 'flawed' = 'good') {
  return new MockModelAdapter((request: ModelRequest) => {
    const input = object(request.input);
    if (request.operation === 'reference_builder')
      return mockReferenceOutput(parseSnapshot(input.snapshot));
    if (request.operation === 'task_assistant')
      return {
        graph:
          variant === 'good'
            ? syntheticGraph(parseSnapshot(input.snapshot))
            : flawedGraph(parseSnapshot(input.snapshot)),
      };
    if (request.operation === 'preference_judge') return { choice: 'A' };
    if (request.operation === 'candidate_generator') {
      const context = object(input.context),
        snapshot = parseSnapshot(context.snapshot),
        graph = syntheticGraph(snapshot);
      let A: MappingCandidate, B: MappingCandidate;
      if (input.stage === 'D2T') {
        A = { stage: 'D2T', topics: graph.topics };
        B = {
          stage: 'D2T',
          topics: graph.topics.map((t) => ({
            ...t,
            label:
              t.id === 'delivery'
                ? 'Delivery commitment and contingency'
                : 'Budget and package value',
          })),
        };
      } else if (input.stage === 'T2A') {
        const topic = object(context.topic);
        const args = graph.arguments.filter((a) =>
          a.topicIds.includes(String(topic.id)),
        );
        A = { stage: 'T2A', arguments: args };
        B = {
          stage: 'T2A',
          arguments: args.map((a) => ({
            ...a,
            outline:
              'Verify the documented condition before offering a commitment.',
            assumptions: ['Confirm whether the stated terms remain current.'],
          })),
        };
      } else {
        const argument = object(context.argument);
        const evidence = graph.evidence.filter(
          (e) => e.targetArgumentId === argument.id,
        );
        A = { stage: 'A2E', evidence };
        B = {
          stage: 'A2E',
          evidence: evidence.map((e) => ({
            ...e,
            relation: 'context',
            explanation:
              'Use the passage as background while confirming its applicability.',
          })),
        };
      }
      return { A, B };
    }
    throw new Error(`The fixture mock does not support ${request.operation}.`);
  }, `deterministic-mock-v1-${variant}`);
}

export async function createSyntheticFixture() {
  const cases = await Promise.all([
    makeCase('synthetic-water-train', 'preference_train', 60, 7500),
    makeCase('synthetic-water-validation', 'critic_validation', 80, 9500),
    makeCase(FIXTURE_CASE_ID, 'sandbox_dev', 100, 12000),
  ]);
  const manifest: DatasetSplitManifest = {
    version: 'synthetic-splits-v1',
    entries: cases.map((c) => ({
      caseId: c.snapshot.caseId,
      scenarioId: c.snapshot.scenarioId,
      sessionId: c.snapshot.sessionId,
      split: c.split,
    })),
  };
  const records: PreferenceRecord[] = [];
  for (const c of cases.filter((c) => c.split !== 'sandbox_dev')) {
    const graph = syntheticGraph(c.snapshot);
    for (const stage of ['D2T', 'T2A', 'A2E'] as const) {
      const task = await generatePreferenceTask(
        createMockModel(),
        DEMO_CONFIG,
        {
          id: `${c.snapshot.caseId}-${stage}`,
          stage,
          context: {
            snapshot: c.snapshot,
            ...(stage === 'T2A'
              ? { topic: graph.topics[0] }
              : stage === 'A2E'
                ? { argument: graph.arguments[0] }
                : {}),
          },
          split: c.split as 'preference_train' | 'critic_validation',
          timestamp: FIXTURE_TIMESTAMP,
        },
      );
      const custom = stage === 'D2T' && c.split === 'preference_train';
      records.push(
        createPreferenceRecord(
          task,
          {
            id: `record-${task.id}`,
            choice: custom ? 'CUSTOM' : 'A',
            ...(custom
              ? {
                  customCandidate: {
                    stage: 'D2T',
                    topics: graph.topics.map((t) => ({
                      ...t,
                      description: `Focus on the documented issue: ${t.description}`,
                    })),
                  },
                }
              : {}),
            reasonTags: [stage === 'A2E' ? 'better_grounded' : 'more_specific'],
            annotatorId: 'synthetic-human',
            validation: 'validated',
            audit: 'ACCEPT',
          },
          DEMO_CONFIG,
          FIXTURE_TIMESTAMP,
        ),
      );
    }
  }
  const snapshot = cases[2].snapshot;
  const goodAssistant: AssistantGraph = {
    kind: 'assistant',
    caseId: snapshot.caseId,
    skillVersion: ASSISTANT_SKILL_VERSION,
    model: 'deterministic-mock-v1',
    graph: syntheticGraph(snapshot),
  };
  const flawedAssistant: AssistantGraph = {
    ...goodAssistant,
    graph: flawedGraph(snapshot),
  };
  return {
    cases,
    manifest,
    records,
    snapshot,
    goodAssistant,
    flawedAssistant,
    referenceOutput: mockReferenceOutput(snapshot),
  };
}
