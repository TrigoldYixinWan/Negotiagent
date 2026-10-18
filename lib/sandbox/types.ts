import type {
  ArgumentNode,
  AssistantGraph,
  CaseSnapshot,
  DialogueTurn,
  EvidenceNode,
  MappingGraph,
  TopicNode,
} from '../negotiation-graph';

export type {
  CaseSnapshot,
  DocumentRef,
  DocumentChunk,
  TopicNode,
  ArgumentNode,
  OpponentScenario,
  EvidenceNode,
  MappingGraph,
  AssistantGraph,
} from '../negotiation-graph';
export const STAGES = ['D2T', 'T2A', 'A2E'] as const;
export type MappingStage = (typeof STAGES)[number];
export const SPLITS = [
  'preference_train',
  'critic_validation',
  'sandbox_dev',
  'final_test',
] as const;
export type DatasetSplit = (typeof SPLITS)[number];
export type EvaluationMode = 'development' | 'final-evaluation';
export type DatasetEntry = {
  caseId: string;
  scenarioId: string;
  sessionId: string;
  split: DatasetSplit;
};
export type DatasetSplitManifest = { version: string; entries: DatasetEntry[] };
export type StoredCase = {
  snapshot: CaseSnapshot;
  futureTurns: DialogueTurn[];
  split: DatasetSplit;
};
export type MappingCandidate =
  | { stage: 'D2T'; topics: TopicNode[] }
  | { stage: 'T2A'; arguments: ArgumentNode[] }
  | { stage: 'A2E'; evidence: EvidenceNode[] };
export type PreferenceContext = {
  snapshot: CaseSnapshot;
  topic?: TopicNode;
  argument?: ArgumentNode;
};
export type PreferenceTask = {
  id: string;
  stage: MappingStage;
  context: PreferenceContext;
  split: DatasetSplit;
  candidates: { A: MappingCandidate; B: MappingCandidate };
  criticModel: string;
  promptVersion: string;
  reasonTaxonomy: string[];
  configurationVersion: string;
  createdAt: string;
};
export type PreferenceChoice = 'A' | 'B' | 'TIE' | 'NEITHER' | 'CUSTOM';
export type HumanAudit = 'ACCEPT' | 'MINOR_EDIT' | 'MAJOR_EDIT' | 'REJECT';
export type PreferenceRecord = {
  id: string;
  task: PreferenceTask;
  choice: PreferenceChoice;
  customCandidate?: MappingCandidate;
  reasonTags: string[];
  note?: string;
  annotatorId: string;
  validation: 'pending' | 'validated';
  audit?: HumanAudit;
  createdAt: string;
};
export type PreferenceExample = {
  stage: MappingStage;
  context: PreferenceContext;
  preferred: MappingCandidate;
  rejected: MappingCandidate;
  reasonTags: string[];
  reason?: string;
  humanCorrection?: MappingCandidate;
  provenance: {
    recordId: string;
    taskId: string;
    caseId: string;
    scenarioId: string;
    sessionId: string;
    split: 'preference_train';
    annotatorId: string;
  };
};
export type PreferenceMemory = {
  version: string;
  createdAt: string;
  collections: Record<MappingStage, PreferenceExample[]>;
};
export type Provenance = {
  source: 'model' | 'human' | 'fixture' | 'adapter';
  documentIds: string[];
  chunkIds: string[];
};
export type ReferenceNode<T> = {
  canonical: T;
  acceptableAlternatives: T[];
  required: boolean;
  importance: number;
  provenance: Provenance;
};
export type ReferenceGraph = {
  kind: 'reference';
  id: string;
  caseId: string;
  snapshotHash: string;
  graph: MappingGraph;
  topics: ReferenceNode<TopicNode>[];
  arguments: ReferenceNode<ArgumentNode>[];
  evidence: ReferenceNode<EvidenceNode>[];
  criticModel: string;
  criticPromptVersion: string;
  preferenceMemoryVersion: string;
  createdAt: string;
  contentHash: string;
};
export const FAILURE_CATEGORIES = [
  'missing_topic',
  'irrelevant_topic',
  'duplicate_topic',
  'missing_argument',
  'wrong_argument',
  'wrong_topic',
  'wrong_stance',
  'wrong_relation',
  'duplicate_argument',
  'unsupported_evidence',
  'missing_source',
  'invalid_quote',
  'unrelated_evidence',
  'missing_required_evidence',
] as const;
export type FailureCategory = (typeof FAILURE_CATEGORIES)[number];
export type Failure = {
  category: FailureCategory;
  nodeId?: string;
  detail: string;
};
export type StageScore = {
  precision: number;
  coverage: number;
  fScore: number;
};
export type Match = {
  assistantIndex: number;
  referenceIndex: number;
  score: number;
};
export type ArgumentCompatibility = {
  semantic: number;
  topic: number;
  stance: number;
  relation: number;
};
export type InternalEvaluationReport = {
  kind: 'internal';
  caseId: string;
  snapshot: CaseSnapshot;
  reference: ReferenceGraph;
  assistant: AssistantGraph;
  scores: { overall: number; S_D2T: number; S_T2A: number; S_A2E: number };
  topics: StageScore & { matrix: number[][]; matches: Match[] };
  arguments: StageScore & {
    matrix: number[][];
    matches: Match[];
    compatibility: ArgumentCompatibility[][];
  };
  evidence: StageScore & {
    grounding: { id: string; score: number; reason: string }[];
    matrix: number[][];
    matches: Match[];
  };
  failures: Failure[];
  configurationVersion: string;
};
export type RecommendationTag =
  | 'review_topic_coverage'
  | 'review_argument_structure'
  | 'verify_source_grounding'
  | 'deduplicate_mappings';
export type OptimizerFeedback = {
  schemaVersion: 'optimizer-feedback-v1';
  scores: { overall: number; D2T: number; T2A: number; A2E: number };
  failureFrequencies: Partial<Record<FailureCategory, number>>;
  recommendations: RecommendationTag[];
};
export type ExperimentConfig = {
  version: string;
  matching: {
    topicThreshold: number;
    argumentThreshold: number;
    argumentSemanticFloor: number;
    evidenceThreshold: number;
    argumentWeights: ArgumentCompatibility;
  };
  stageWeights: { D2T: number; T2A: number; A2E: number };
  evidenceConfidenceThreshold: number;
  criticAgreementThreshold: number | null;
  retrievalLimitPerStage: number;
  generation: {
    temperature: number;
    maxTokens: number;
    maxInputCharacters: number;
  };
  reasonTags: string[];
  mockSynonyms: Record<string, string>;
};
export type ExperimentRunManifest = {
  runId: string;
  assistantSkillVersion: string;
  criticPromptVersion: string;
  preferenceMemoryVersion: string;
  referenceVersion: string;
  datasetSplitVersion: string;
  configurationVersion: string;
  configurationHash: string;
  snapshotHash: string;
  caseId: string;
  mode: EvaluationMode;
  modelIdentifier: string;
  generation: ExperimentConfig['generation'];
  timestamp: string;
  baselineRunId?: string;
  evaluatorIdentifier?: string;
};
export type ExperimentRun = {
  manifest: ExperimentRunManifest;
  report: InternalEvaluationReport;
  feedback: OptimizerFeedback;
};

export type CriticCalibration = {
  id: string;
  createdAt: string;
  modelIdentifier: string;
  promptVersion: string;
  memoryVersion: string;
  configurationHash: string;
  datasetVersion: string;
  agreement: number | null;
  baselineAgreement: number | null;
  byStage: Record<
    MappingStage,
    {
      count: number;
      agreement: number | null;
      baselineAgreement: number | null;
    }
  >;
  comparisons: {
    recordId: string;
    stage: MappingStage;
    expected: string;
    predicted: string;
    baselinePredicted: string;
    agrees: boolean;
    demonstrationRecordIds: string[];
  }[];
  excluded: number;
  threshold: number | null;
  passed: boolean | null;
};

export type ReferenceAuditRecord = {
  id: string;
  referenceId: string;
  runId: string;
  decision: HumanAudit;
  reviewer: string;
  note: string;
  createdAt: string;
};
