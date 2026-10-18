import type { DocumentVisibility } from './document-types';

export type DocumentRef = {
  id: string;
  name: string;
  visibility: DocumentVisibility;
  availableAtTurn: number;
  contentHash: string;
};
export type DocumentChunk = {
  id: string;
  documentId: string;
  position: number;
  text: string;
};
export type DialogueTurn = {
  index: number;
  role: 'user' | 'assistant' | 'counterparty';
  text: string;
};
export type CaseSnapshot = {
  caseId: string;
  scenarioId: string;
  sessionId: string;
  version: string;
  asOfTurn: number;
  documents: DocumentRef[];
  chunks: DocumentChunk[];
  dialoguePrefix: DialogueTurn[];
  taskContext?: { role: string; goals: string[]; constraints: string[] };
};
export type TopicNode = {
  id: string;
  label: string;
  description: string;
  documentIds: string[];
};
export type ArgumentStance = 'support' | 'oppose' | 'conditional' | 'neutral';
export type ArgumentRelation =
  | 'claim'
  | 'counterargument'
  | 'rebuttal'
  | 'concession';
export type ArgumentNode = {
  id: string;
  topicIds: string[];
  outline: string;
  claim: string;
  premises: string[];
  assumptions: string[];
  qualifiers: string[];
  stance: ArgumentStance;
  relation: ArgumentRelation;
  opponentScenarioIds: string[];
  evidenceIds: string[];
};
export type OpponentScenario = {
  id: string;
  topicIds: string[];
  position: string;
  assumptions: string[];
};
export type EvidenceRelation = 'supports' | 'refutes' | 'qualifies' | 'context';
export type EvidenceNode = {
  id: string;
  documentId: string;
  chunkId: string;
  quote: string;
  start: number;
  end: number;
  targetArgumentId: string;
  relation: EvidenceRelation;
  explanation: string;
};
export type ArgumentEdge = {
  from: string;
  to: string;
  relation: 'supports' | 'attacks' | 'qualifies' | 'depends_on';
};
export type MappingGraph = {
  documents: DocumentRef[];
  topics: TopicNode[];
  arguments: ArgumentNode[];
  evidence: EvidenceNode[];
  opponentScenarios: OpponentScenario[];
  argumentRelations: ArgumentEdge[];
};
export type AssistantGraph = {
  kind: 'assistant';
  caseId: string;
  skillVersion: string;
  model: string;
  graph: MappingGraph;
};
export type AgendaItem = {
  id: string;
  topic: string;
  arguments: { id: string; outline: string }[];
};

export function projectAgenda(graph: MappingGraph): AgendaItem[] {
  return graph.topics.map((topic) => ({
    id: topic.id,
    topic: topic.label,
    arguments: graph.arguments
      .filter((argument) => argument.topicIds.includes(topic.id))
      .map((argument) => ({ id: argument.id, outline: argument.outline })),
  }));
}

export function object(
  value: unknown,
  label = 'Value',
): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`${label} must be an object.`);
  return value as Record<string, unknown>;
}
export function exactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
  label: string,
) {
  if (Object.keys(value).some((key) => !keys.includes(key)))
    throw new Error(`${label} contains unexpected fields.`);
}
export function text(
  value: unknown,
  label: string,
  allowEmpty = false,
): string {
  if (typeof value !== 'string' || (!allowEmpty && !value.trim()))
    throw new Error(`${label} must be text.`);
  return value;
}
export function list(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value) || value.length > 2_000)
    throw new Error(`${label} must be a bounded array.`);
  return value;
}
export function strings(value: unknown, label: string): string[] {
  return list(value, label).map((item) => text(item, label));
}
export function integer(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw new Error(`${label} must be a nonnegative integer.`);
  return value;
}
export function member<T extends string>(
  value: unknown,
  choices: readonly T[],
  label: string,
): T {
  if (typeof value !== 'string' || !choices.includes(value as T))
    throw new Error(`${label} is invalid.`);
  return value as T;
}
function uniqueIds(items: { id: string }[], label: string) {
  if (new Set(items.map((item) => item.id)).size !== items.length)
    throw new Error(`${label} IDs must be unique.`);
}
export function parseDocument(value: unknown): DocumentRef {
  const v = object(value);
  return {
    id: text(v.id, 'Document ID'),
    name: text(v.name, 'Document name'),
    visibility: member(
      v.visibility,
      ['public', 'only_me'],
      'Document visibility',
    ),
    availableAtTurn: integer(v.availableAtTurn, 'Document availability'),
    contentHash: text(v.contentHash, 'Document hash'),
  };
}
export function parseTopic(value: unknown): TopicNode {
  const v = object(value);
  return {
    id: text(v.id, 'Topic ID'),
    label: text(v.label, 'Topic label'),
    description: text(v.description, 'Topic description', true),
    documentIds: strings(v.documentIds, 'Topic documents'),
  };
}
export function parseArgument(value: unknown): ArgumentNode {
  const v = object(value);
  return {
    id: text(v.id, 'Argument ID'),
    topicIds: strings(v.topicIds, 'Argument topics'),
    outline: text(v.outline, 'Outline'),
    claim: text(v.claim, 'Claim'),
    premises: strings(v.premises, 'Premises'),
    assumptions: strings(v.assumptions, 'Assumptions'),
    qualifiers: strings(v.qualifiers, 'Qualifiers'),
    stance: member(
      v.stance,
      ['support', 'oppose', 'conditional', 'neutral'],
      'Stance',
    ),
    relation: member(
      v.relation,
      ['claim', 'counterargument', 'rebuttal', 'concession'],
      'Argument relation',
    ),
    opponentScenarioIds: strings(v.opponentScenarioIds, 'Opponent scenarios'),
    evidenceIds: strings(v.evidenceIds, 'Evidence IDs'),
  };
}
export function parseEvidence(value: unknown): EvidenceNode {
  const v = object(value);
  return {
    id: text(v.id, 'Evidence ID'),
    documentId: text(v.documentId, 'Evidence document'),
    chunkId: text(v.chunkId, 'Evidence chunk'),
    quote: text(v.quote, 'Quote'),
    start: integer(v.start, 'Quote start'),
    end: integer(v.end, 'Quote end'),
    targetArgumentId: text(v.targetArgumentId, 'Evidence target'),
    relation: member(
      v.relation,
      ['supports', 'refutes', 'qualifies', 'context'],
      'Evidence relation',
    ),
    explanation: text(v.explanation, 'Evidence explanation'),
  };
}

// Structural validation deliberately allows dangling evidence/source IDs: the evaluator must score them as failures.
export function parseMappingGraph(value: unknown): MappingGraph {
  const v = object(value, 'MappingGraph');
  exactKeys(
    v,
    [
      'documents',
      'topics',
      'arguments',
      'evidence',
      'opponentScenarios',
      'argumentRelations',
    ],
    'MappingGraph',
  );
  const graph: MappingGraph = {
    documents: list(v.documents, 'Documents').map(parseDocument),
    topics: list(v.topics, 'Topics').map(parseTopic),
    arguments: list(v.arguments, 'Arguments').map(parseArgument),
    evidence: list(v.evidence, 'Evidence').map(parseEvidence),
    opponentScenarios: list(v.opponentScenarios, 'Opponent scenarios').map(
      (item) => {
        const s = object(item);
        return {
          id: text(s.id, 'Scenario ID'),
          topicIds: strings(s.topicIds, 'Scenario topics'),
          position: text(s.position, 'Opponent position'),
          assumptions: strings(s.assumptions, 'Scenario assumptions'),
        };
      },
    ),
    argumentRelations: list(v.argumentRelations, 'Argument relations').map(
      (item) => {
        const e = object(item);
        return {
          from: text(e.from, 'Edge origin'),
          to: text(e.to, 'Edge target'),
          relation: member(
            e.relation,
            ['supports', 'attacks', 'qualifies', 'depends_on'],
            'Edge relation',
          ),
        };
      },
    ),
  };
  for (const [label, nodes] of Object.entries(graph)) {
    if (label !== 'argumentRelations')
      uniqueIds(nodes as { id: string }[], label);
  }
  return graph;
}

export function parseSnapshot(value: unknown): CaseSnapshot {
  const v = object(value, 'CaseSnapshot');
  exactKeys(
    v,
    [
      'caseId',
      'scenarioId',
      'sessionId',
      'version',
      'asOfTurn',
      'documents',
      'chunks',
      'dialoguePrefix',
      'taskContext',
    ],
    'CaseSnapshot',
  );
  const asOfTurn = integer(v.asOfTurn, 'Snapshot cutoff');
  const context =
    v.taskContext === undefined
      ? undefined
      : object(v.taskContext, 'Task context');
  if (context)
    exactKeys(context, ['role', 'goals', 'constraints'], 'Task context');
  const taskContext = context
    ? {
        role: text(context.role, 'Role'),
        goals: strings(context.goals, 'Goals'),
        constraints: strings(context.constraints, 'Constraints'),
      }
    : undefined;
  const documents = list(v.documents, 'Documents').map(parseDocument);
  const chunks = list(v.chunks, 'Chunks').map((item) => {
    const c = object(item);
    exactKeys(c, ['id', 'documentId', 'position', 'text'], 'DocumentChunk');
    return {
      id: text(c.id, 'Chunk ID'),
      documentId: text(c.documentId, 'Chunk document'),
      position: integer(c.position, 'Chunk position'),
      text: text(c.text, 'Chunk text'),
    };
  });
  const dialoguePrefix = list(v.dialoguePrefix, 'Dialogue prefix').map(
    (item) => {
      const t = object(item);
      exactKeys(t, ['index', 'role', 'text'], 'DialogueTurn');
      return {
        index: integer(t.index, 'Turn index'),
        role: member(
          t.role,
          ['user', 'assistant', 'counterparty'],
          'Turn role',
        ),
        text: text(t.text, 'Dialogue text'),
      };
    },
  );
  uniqueIds(documents, 'Document');
  uniqueIds(chunks, 'Chunk');
  const documentIds = new Set(documents.map((d) => d.id));
  if (
    documents.some((d) => d.availableAtTurn > asOfTurn) ||
    dialoguePrefix.some((t) => t.index > asOfTurn)
  )
    throw new Error(
      'Future information is forbidden in a current CaseSnapshot.',
    );
  if (chunks.some((c) => !documentIds.has(c.documentId)))
    throw new Error('Snapshot chunk has no available source document.');
  if (
    dialoguePrefix.some(
      (t, i) => i > 0 && t.index <= dialoguePrefix[i - 1].index,
    )
  )
    throw new Error(
      'Dialogue prefix must have unique, increasing turn indices.',
    );
  return {
    caseId: text(v.caseId, 'Case ID'),
    scenarioId: text(v.scenarioId, 'Scenario ID'),
    sessionId: text(v.sessionId, 'Session ID'),
    version: text(v.version, 'Snapshot version'),
    asOfTurn,
    documents,
    chunks,
    dialoguePrefix,
    ...(taskContext ? { taskContext } : {}),
  };
}

export function createCaseSnapshot(
  input: Omit<CaseSnapshot, 'dialoguePrefix'> & { dialogue: DialogueTurn[] },
) {
  const documents = input.documents.filter(
    (d) => d.availableAtTurn <= input.asOfTurn,
  );
  const ids = new Set(documents.map((d) => d.id));
  const snapshot = parseSnapshot({
    caseId: input.caseId,
    scenarioId: input.scenarioId,
    sessionId: input.sessionId,
    version: input.version,
    asOfTurn: input.asOfTurn,
    documents,
    chunks: input.chunks.filter((c) => ids.has(c.documentId)),
    dialoguePrefix: input.dialogue.filter((t) => t.index <= input.asOfTurn),
    ...(input.taskContext ? { taskContext: input.taskContext } : {}),
  });
  return {
    snapshot,
    futureTurns: structuredClone(
      input.dialogue.filter((t) => t.index > input.asOfTurn),
    ),
  };
}

export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object')
    return `{${Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b, 'en'))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`)
      .join(',')}}`;
  return JSON.stringify(value);
}
export async function contentHash(value: unknown) {
  const bytes = new TextEncoder().encode(canonicalJson(value));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}
