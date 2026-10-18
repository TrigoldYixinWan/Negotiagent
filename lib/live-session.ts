import type { DocumentVisibility, RagSource } from './document-types';
import type { AssistantGraph, DocumentChunk } from './negotiation-graph';

export type SessionMode = 'smart' | 'professional';
export type NodeLane = 'workspace' | 'chat';
export type PreparationStatus =
  | 'unprepared'
  | 'preparing'
  | 'prepared'
  | 'failed';

export type PreparationManifestItem = {
  id: string;
  name: string;
  visibility: DocumentVisibility;
  updatedAt: number;
  sourceCharacters: number;
  chunkCount: number;
  processedCharacters: number;
  workspaceMode?: 'cloud' | 'local';
};

export type NegotiationBrief = {
  executiveSummary: string[];
  publicSituation: string[];
  ownerPosition: string[];
  disclosureBoundaries: string[];
  issuePlan: Array<{
    issue: string;
    priority: number;
    publicBasis: string;
    ownerGoal: string;
    stage: string;
    nextAction: string;
    disclosure: string;
  }>;
  parties: string[];
  objectives: string[];
  interests: string[];
  constraints: string[];
  leverage: string[];
  alternatives: string[];
  risks: string[];
  evidenceGaps: string[];
};

export type PreparedModuleItem = {
  id: string;
  label: string;
  stageId?: string;
  time?: string;
  sentences: string[];
  sourceNumbers: number[];
};

export type PreparedModules = {
  process: PreparedModuleItem[];
  agenda: PreparedModuleItem[];
  goals: PreparedModuleItem[];
  techniques: PreparedModuleItem[];
};

export type PreparationRun = {
  runId: string;
  segmentId: string;
  runIndex: number;
  status: Exclude<PreparationStatus, 'unprepared'>;
  clientEventId: string | null;
  model: string | null;
  fallbackUsed: boolean;
  documentCount: number;
  sourceCharacterCount: number;
  contextManifest: PreparationManifestItem[];
  brief: NegotiationBrief | null;
  modules: PreparedModules | null;
  sources: RagSource[];
  error: string | null;
  startedAt: number;
  completedAt: number | null;
};

export type LiveSession = {
  id: string;
  title: string;
  mode: SessionMode;
  activeStage: string;
  preparationStatus: PreparationStatus;
  currentPreparationRunId: string | null;
  preparationRunIndex: number;
  preparationStartedAt: number | null;
  preparationCompletedAt: number | null;
  preparationError: string | null;
  preparation: PreparationRun | null;
  storagePrefix: string;
  createdAt: number;
  updatedAt: number;
};

export type InteractionNode = {
  id: string;
  sessionId: string;
  parentNodeId: string | null;
  preparationRunId: string | null;
  turnIndex: number | null;
  lane: NodeLane;
  kind: string;
  nodeKey: string;
  path: string;
  position: number;
  content: string;
  metadata: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
};

export type InteractionEvent = {
  id: string;
  sessionId: string;
  nodeId: string | null;
  preparationRunId: string | null;
  clientEventId: string | null;
  eventType: string;
  value: string;
  sequence: number;
  createdAt: number;
};

export type LiveChatMessage = {
  id: string;
  sessionId: string;
  preparationRunId: string | null;
  turnIndex: number;
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
  sentences: InteractionNode[];
  sources?: RagSource[];
};

export type LiveSessionSnapshot = {
  assistantGraph?: AssistantGraph | null;
  assistantSources?: DocumentChunk[];
  session: LiveSession;
  preparationStatus: PreparationStatus;
  preparationRun: PreparationRun | null;
  preparationHistory: PreparationRun[];
  nodes: InteractionNode[];
  events: InteractionEvent[];
  chatMessages: LiveChatMessage[];
};

export type SeedNode = {
  nodeKey: string;
  path: string;
  position: number;
  kind:
    | 'process'
    | 'agenda'
    | 'goal'
    | 'technique_summary'
    | 'technique_guidance';
  content: string;
  metadata: Record<string, string | number | boolean>;
};

export const PROCESS_STAGES = [
  { id: 'prepare', label: 'Prepare', short: 'Mandate and alternatives' },
  { id: 'open', label: 'Open', short: 'Authority and agenda' },
  { id: 'explore', label: 'Explore', short: 'Interests and constraints' },
  { id: 'package', label: 'Package', short: 'Conditional trades' },
  { id: 'close', label: 'Close', short: 'Commitments and record' },
] as const;

export const SEED_NODES: SeedNode[] = [
  {
    nodeKey: 'process.prepare',
    path: 'workspace.process.01',
    position: 10,
    kind: 'process',
    content:
      'Define mandates, BATNA, reservation points, and evidence gaps before entering the room.',
    metadata: { stageId: 'prepare', stageIndex: 0 },
  },
  {
    nodeKey: 'process.open',
    path: 'workspace.process.02',
    position: 20,
    kind: 'process',
    content:
      'Confirm authority, purpose, agenda, and ground rules before exchanging positions.',
    metadata: { stageId: 'open', stageIndex: 1 },
  },
  {
    nodeKey: 'process.explore',
    path: 'workspace.process.03',
    position: 30,
    kind: 'process',
    content:
      'Test interests, constraints, priorities, and decision criteria with calibrated questions.',
    metadata: { stageId: 'explore', stageIndex: 2 },
  },
  {
    nodeKey: 'process.package',
    path: 'workspace.process.04',
    position: 40,
    kind: 'process',
    content:
      'Trade across issues with conditional proposals instead of conceding item by item.',
    metadata: { stageId: 'package', stageIndex: 3 },
  },
  {
    nodeKey: 'process.close',
    path: 'workspace.process.05',
    position: 50,
    kind: 'process',
    content:
      'Confirm owners, dates, contingencies, and the written record before adjournment.',
    metadata: { stageId: 'close', stageIndex: 4 },
  },
  {
    nodeKey: 'agenda.opening',
    path: 'workspace.agenda.01',
    position: 110,
    kind: 'agenda',
    content:
      'Confirm participants, authority, purpose, and the working agenda.',
    metadata: { time: '00:00', label: 'Opening alignment', stageId: 'open' },
  },
  {
    nodeKey: 'agenda.exchange',
    path: 'workspace.agenda.02',
    position: 120,
    kind: 'agenda',
    content:
      'Surface interests, constraints, assumptions, and missing evidence.',
    metadata: {
      time: '00:10',
      label: 'Information exchange',
      stageId: 'explore',
    },
  },
  {
    nodeKey: 'agenda.design',
    path: 'workspace.agenda.03',
    position: 130,
    kind: 'agenda',
    content: 'Build multi-issue packages and test conditional trades.',
    metadata: { time: '00:30', label: 'Option design', stageId: 'package' },
  },
  {
    nodeKey: 'agenda.decision',
    path: 'workspace.agenda.04',
    position: 140,
    kind: 'agenda',
    content: 'Record commitments, owners, deadlines, and unresolved items.',
    metadata: { time: '00:50', label: 'Decision and close', stageId: 'close' },
  },
  {
    nodeKey: 'goal.authority',
    path: 'workspace.goals.01',
    position: 210,
    kind: 'goal',
    content: 'Confirm who can authorize a final agreement.',
    metadata: { checked: false },
  },
  {
    nodeKey: 'goal.interests',
    path: 'workspace.goals.02',
    position: 220,
    kind: 'goal',
    content: "Identify the counterpart's top three interests and constraints.",
    metadata: { checked: false },
  },
  {
    nodeKey: 'goal.batna',
    path: 'workspace.goals.03',
    position: 230,
    kind: 'goal',
    content: 'Protect the reservation point and preserve the BATNA.',
    metadata: { checked: false },
  },
  {
    nodeKey: 'goal.options',
    path: 'workspace.goals.04',
    position: 240,
    kind: 'goal',
    content:
      'Generate at least two package options before discussing final numbers.',
    metadata: { checked: false },
  },
  {
    nodeKey: 'goal.commitments',
    path: 'workspace.goals.05',
    position: 250,
    kind: 'goal',
    content: 'Capture every commitment with an owner and deadline.',
    metadata: { checked: false },
  },
  {
    nodeKey: 'technique.questions.summary',
    path: 'workspace.techniques.questions.summary',
    position: 310,
    kind: 'technique_summary',
    content:
      'Use calibrated questions to uncover constraints without inviting a defensive yes-or-no response.',
    metadata: { techniqueId: 'questions', label: 'Calibrated questions' },
  },
  {
    nodeKey: 'technique.questions.guidance.01',
    path: 'workspace.techniques.questions.guidance.01',
    position: 311,
    kind: 'technique_guidance',
    content:
      'Begin with what or how, then leave enough silence for the counterpart to explain.',
    metadata: { techniqueId: 'questions' },
  },
  {
    nodeKey: 'technique.label.summary',
    path: 'workspace.techniques.label.summary',
    position: 320,
    kind: 'technique_summary',
    content:
      'Label a likely interest or concern, then ask the counterpart to correct the label.',
    metadata: { techniqueId: 'label', label: 'Label and verify' },
  },
  {
    nodeKey: 'technique.label.guidance.01',
    path: 'workspace.techniques.label.guidance.01',
    position: 321,
    kind: 'technique_guidance',
    content:
      'Use tentative language such as it sounds like, and treat any correction as useful evidence.',
    metadata: { techniqueId: 'label' },
  },
  {
    nodeKey: 'technique.trade.summary',
    path: 'workspace.techniques.trade.summary',
    position: 330,
    kind: 'technique_summary',
    content:
      'Make every movement conditional so that value is exchanged rather than given away.',
    metadata: { techniqueId: 'trade', label: 'Conditional trading' },
  },
  {
    nodeKey: 'technique.trade.guidance.01',
    path: 'workspace.techniques.trade.guidance.01',
    position: 331,
    kind: 'technique_guidance',
    content:
      'Frame the proposal as if you can provide one item, then you would need a specific return item.',
    metadata: { techniqueId: 'trade' },
  },
  {
    nodeKey: 'technique.summary.summary',
    path: 'workspace.techniques.summary.summary',
    position: 340,
    kind: 'technique_summary',
    content:
      'Summarize the current understanding and invite a precise correction before moving forward.',
    metadata: { techniqueId: 'summary', label: 'Summarize and test' },
  },
  {
    nodeKey: 'technique.summary.guidance.01',
    path: 'workspace.techniques.summary.guidance.01',
    position: 341,
    kind: 'technique_guidance',
    content:
      'Separate agreed facts, open assumptions, unresolved issues, and the next decision in the recap.',
    metadata: { techniqueId: 'summary' },
  },
];

export type BulkDocument = {
  id: string;
  name: string;
  visibility: DocumentVisibility;
  extractedText: string;
};
