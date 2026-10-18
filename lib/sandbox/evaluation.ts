import {
  member,
  object,
  parseMappingGraph,
  parseSnapshot,
  type ArgumentNode,
  type EvidenceNode,
  type CaseSnapshot,
} from '../negotiation-graph';
import { validateConfig } from './config';
import {
  boundedScore,
  maximumWeightMatching,
  stageScore,
  DeterministicMatcher,
  type ArgumentMatcher,
  type TopicMatcher,
} from './matching';
import type { ModelAdapter } from './model';
import { CRITIC_PROMPT_VERSION, EVIDENCE_JUDGE_PROMPT } from './prompts';
import type {
  ArgumentCompatibility,
  AssistantGraph,
  ExperimentConfig,
  Failure,
  InternalEvaluationReport,
  ReferenceGraph,
} from './types';

export interface EvidenceRelationJudge {
  judge(input: { quote: string; argument: ArgumentNode }): Promise<{
    relation: 'supports' | 'refutes' | 'qualifies' | 'unrelated';
    confidence: number;
  }>;
}
export class DeterministicEvidenceJudge implements EvidenceRelationJudge {
  private readonly matcher: DeterministicMatcher;
  constructor(private readonly config: ExperimentConfig) {
    this.matcher = new DeterministicMatcher(config.mockSynonyms);
  }
  async judge(input: { quote: string; argument: ArgumentNode }) {
    const score = this.matcher.scoreText(
      input.quote,
      [input.argument.claim, ...input.argument.premises].join(' '),
    );
    const quoteNumbers = new Set(input.quote.match(/\d+/g) || []);
    const incompatibleNumber = (input.argument.claim.match(/\d+/g) || []).some(
      (n) => !quoteNumbers.has(n),
    );
    const negated =
      /\b(not|never|cannot)\b/i.test(input.quote) !==
      /\b(not|never|cannot)\b/i.test(input.argument.claim);
    const relation =
      score < this.config.matching.evidenceThreshold
        ? 'unrelated'
        : incompatibleNumber || negated
          ? 'refutes'
          : /\b(if|unless|subject to)\b/i.test(input.quote)
            ? 'qualifies'
            : 'supports';
    return { relation, confidence: score } as Awaited<
      ReturnType<EvidenceRelationJudge['judge']>
    >;
  }
}
export class ModelEvidenceRelationJudge implements EvidenceRelationJudge {
  constructor(
    private readonly model: ModelAdapter,
    private readonly config: ExperimentConfig,
  ) {}
  async judge(input: { quote: string; argument: ArgumentNode }) {
    const result = object(
      await this.model.complete({
        operation: 'evidence_relation',
        promptVersion: CRITIC_PROMPT_VERSION,
        system: EVIDENCE_JUDGE_PROMPT,
        input,
        generation: this.config.generation,
      }),
    );
    return {
      relation: member(
        result.relation,
        ['supports', 'refutes', 'qualifies', 'unrelated'],
        'Evidence judgment',
      ),
      confidence: boundedScore(result.confidence),
    };
  }
}

export function verifyEvidenceSource(
  evidence: EvidenceNode,
  snapshot: CaseSnapshot,
) {
  const document = snapshot.documents.find((d) => d.id === evidence.documentId);
  const chunk = snapshot.chunks.find((c) => c.id === evidence.chunkId);
  if (!document || !chunk || chunk.documentId !== document.id)
    return 'missing_source' as const;
  if (
    !evidence.quote ||
    evidence.start < 0 ||
    evidence.end <= evidence.start ||
    evidence.end > chunk.text.length ||
    chunk.text.slice(evidence.start, evidence.end) !== evidence.quote
  )
    return 'invalid_quote' as const;
  return null;
}

function overlap(a: string[], b: string[]) {
  const left = new Set(a),
    right = new Set(b);
  return Math.max(left.size, right.size)
    ? [...left].filter((id) => right.has(id)).length /
        Math.max(left.size, right.size)
    : 1;
}
function failure(
  failures: Failure[],
  category: Failure['category'],
  nodeId: string,
  detail: string,
) {
  failures.push({ category, nodeId, detail });
}

export async function evaluateGraphs(input: {
  snapshot: CaseSnapshot;
  reference: ReferenceGraph;
  assistant: AssistantGraph;
  config: ExperimentConfig;
  topicMatcher: TopicMatcher;
  argumentMatcher: ArgumentMatcher;
  evidenceJudge: EvidenceRelationJudge;
}): Promise<InternalEvaluationReport> {
  const { reference, assistant, topicMatcher, argumentMatcher, evidenceJudge } =
    input;
  const config = validateConfig(input.config),
    snapshot = parseSnapshot(input.snapshot),
    graph = parseMappingGraph(assistant.graph);
  if (
    assistant.caseId !== snapshot.caseId ||
    reference.caseId !== snapshot.caseId
  )
    throw new Error('Graph case IDs must match the snapshot.');
  if (
    Math.max(
      graph.topics.length,
      graph.arguments.length,
      graph.evidence.length,
      reference.topics.length,
      reference.arguments.length,
      reference.evidence.length,
    ) > 200
  )
    throw new Error('Graph evaluation exceeds the 200-node stage limit.');
  const failures: Failure[] = [];
  const docIds = new Set(snapshot.documents.map((d) => d.id));
  const topicMatrix: number[][] = [];
  for (const topic of graph.topics) {
    const row: number[] = [];
    for (const ref of reference.topics) {
      let best = 0;
      for (const alternative of [
        ref.canonical,
        ...ref.acceptableAlternatives,
      ]) {
        const semantic = boundedScore(
          await topicMatcher.scoreTopic(topic, alternative),
        );
        const validDocs = topic.documentIds.every((id) => docIds.has(id));
        best = Math.max(
          best,
          validDocs
            ? semantic * overlap(topic.documentIds, alternative.documentIds)
            : 0,
        );
      }
      row.push(best);
    }
    topicMatrix.push(row);
  }
  const topicMatches = maximumWeightMatching(
    topicMatrix,
    reference.topics.length,
    config.matching.topicThreshold,
  );
  const topicMap = new Map(
    topicMatches.map((m) => [
      graph.topics[m.assistantIndex].id,
      reference.topics[m.referenceIndex].canonical.id,
    ]),
  );
  reference.topics.forEach((ref, i) => {
    if (ref.required && !topicMatches.some((m) => m.referenceIndex === i))
      failure(
        failures,
        'missing_topic',
        ref.canonical.id,
        'A required topic has no matching realization.',
      );
  });
  graph.topics.forEach((topic, i) => {
    if (!topicMatches.some((m) => m.assistantIndex === i))
      failure(
        failures,
        topicMatrix[i].some((s) => s >= config.matching.topicThreshold)
          ? 'duplicate_topic'
          : 'irrelevant_topic',
        topic.id,
        'Topic did not receive unique matching credit.',
      );
  });

  const argumentMatrix: number[][] = [],
    compatibility: ArgumentCompatibility[][] = [];
  const weights = config.matching.argumentWeights,
    weightSum = Object.values(weights).reduce((a, b) => a + b, 0);
  for (const argument of graph.arguments) {
    const row: number[] = [],
      details: ArgumentCompatibility[] = [];
    for (const ref of reference.arguments) {
      let best = -1,
        chosen: ArgumentCompatibility = {
          semantic: 0,
          topic: 0,
          stance: 0,
          relation: 0,
        };
      for (const alternative of [
        ref.canonical,
        ...ref.acceptableAlternatives,
      ]) {
        const dimensions: ArgumentCompatibility = {
          semantic: boundedScore(
            await argumentMatcher.scoreArgument(argument, alternative),
          ),
          topic: overlap(
            argument.topicIds.map(
              (id) => topicMap.get(id) || `unmatched:${id}`,
            ),
            alternative.topicIds,
          ),
          stance: argument.stance === alternative.stance ? 1 : 0,
          relation: argument.relation === alternative.relation ? 1 : 0,
        };
        const score =
          dimensions.semantic < config.matching.argumentSemanticFloor
            ? 0
            : (dimensions.semantic * weights.semantic +
                dimensions.topic * weights.topic +
                dimensions.stance * weights.stance +
                dimensions.relation * weights.relation) /
              weightSum;
        if (score > best) {
          best = score;
          chosen = dimensions;
        }
      }
      row.push(Math.max(0, best));
      details.push(chosen);
    }
    argumentMatrix.push(row);
    compatibility.push(details);
  }
  const argumentMatches = maximumWeightMatching(
    argumentMatrix,
    reference.arguments.length,
    config.matching.argumentThreshold,
  );
  const argumentMap = new Map(
    argumentMatches.map((m) => [
      graph.arguments[m.assistantIndex].id,
      reference.arguments[m.referenceIndex].canonical.id,
    ]),
  );
  reference.arguments.forEach((ref, i) => {
    if (ref.required && !argumentMatches.some((m) => m.referenceIndex === i))
      failure(
        failures,
        'missing_argument',
        ref.canonical.id,
        'Required argument is missing.',
      );
  });
  graph.arguments.forEach((argument, i) => {
    const match = argumentMatches.find((m) => m.assistantIndex === i);
    if (!match)
      failure(
        failures,
        argumentMatrix[i].some((s) => s >= config.matching.argumentThreshold)
          ? 'duplicate_argument'
          : 'wrong_argument',
        argument.id,
        'Argument did not receive unique matching credit.',
      );
    // Diagnose against the closest meaning as well as assigning structural credit. Otherwise an
    // incorrect topic attachment could make the weighted assignment hide the very error it caused.
    const nearest = compatibility[i].reduce(
      (best, d, index) =>
        d.semantic > (compatibility[i][best]?.semantic ?? -1) ? index : best,
      0,
    );
    const d = compatibility[i][nearest];
    if (!d) return;
    if (d.semantic < config.matching.argumentThreshold)
      failure(
        failures,
        'wrong_argument',
        argument.id,
        'Argument meaning is incompatible.',
      );
    if (d.topic < 1)
      failure(
        failures,
        'wrong_topic',
        argument.id,
        'Argument is attached to an incompatible topic.',
      );
    if (d.stance < 1)
      failure(
        failures,
        'wrong_stance',
        argument.id,
        'Argument stance is incompatible.',
      );
    if (d.relation < 1)
      failure(
        failures,
        'wrong_relation',
        argument.id,
        'Argumentative relation is incompatible.',
      );
  });
  for (const edge of graph.argumentRelations)
    if (
      !graph.arguments.some((a) => a.id === edge.from) ||
      !graph.arguments.some((a) => a.id === edge.to)
    )
      failure(
        failures,
        'wrong_relation',
        edge.from,
        'Argument edge has a missing endpoint.',
      );

  const grounding: InternalEvaluationReport['evidence']['grounding'] = [];
  for (const evidence of graph.evidence) {
    const sourceFailure = verifyEvidenceSource(evidence, snapshot);
    const target = graph.arguments.find(
      (a) => a.id === evidence.targetArgumentId,
    );
    if (sourceFailure) {
      failure(
        failures,
        sourceFailure,
        evidence.id,
        'Source provenance or exact quote cannot be verified.',
      );
      grounding.push({ id: evidence.id, score: 0, reason: sourceFailure });
      continue;
    }
    if (!target || !target.evidenceIds.includes(evidence.id)) {
      failure(
        failures,
        'unsupported_evidence',
        evidence.id,
        'Target argument is missing or does not link this evidence.',
      );
      grounding.push({ id: evidence.id, score: 0, reason: 'missing_target' });
      continue;
    }
    const judgment = await evidenceJudge.judge({
      quote: evidence.quote,
      argument: target,
    });
    boundedScore(judgment.confidence);
    const plausible =
      judgment.relation !== 'unrelated' &&
      (evidence.relation === 'context' ||
        evidence.relation === judgment.relation) &&
      judgment.confidence >= config.evidenceConfidenceThreshold;
    if (!plausible)
      failure(
        failures,
        judgment.relation === 'unrelated'
          ? 'unrelated_evidence'
          : 'unsupported_evidence',
        evidence.id,
        'The claimed evidence relationship was not established.',
      );
    grounding.push({
      id: evidence.id,
      score: plausible ? 1 : 0,
      reason: judgment.relation,
    });
  }
  const evidenceMatrix = graph.evidence.map((e, i) =>
    reference.evidence.map((ref) =>
      Math.max(
        ...[ref.canonical, ...ref.acceptableAlternatives].map((r) => {
          if (
            !grounding[i].score ||
            argumentMap.get(e.targetArgumentId) !== r.targetArgumentId ||
            e.documentId !== r.documentId ||
            e.chunkId !== r.chunkId ||
            e.relation !== r.relation
          )
            return 0;
          const intersection = Math.max(
            0,
            Math.min(e.end, r.end) - Math.max(e.start, r.start),
          );
          return intersection / Math.max(e.end - e.start, r.end - r.start);
        }),
      ),
    ),
  );
  const evidenceMatches = maximumWeightMatching(
    evidenceMatrix,
    reference.evidence.length,
    config.matching.evidenceThreshold,
  );
  reference.evidence.forEach((ref, i) => {
    if (ref.required && !evidenceMatches.some((m) => m.referenceIndex === i))
      failure(
        failures,
        'missing_required_evidence',
        ref.canonical.id,
        'Required evidence has no grounded matching item.',
      );
  });
  const topics = {
    ...stageScore(graph.topics.length, reference.topics, topicMatches),
    matrix: topicMatrix,
    matches: topicMatches,
  };
  const argumentsScore = {
    ...stageScore(graph.arguments.length, reference.arguments, argumentMatches),
    matrix: argumentMatrix,
    matches: argumentMatches,
    compatibility,
  };
  const evidenceScore = {
    ...stageScore(graph.evidence.length, reference.evidence, evidenceMatches),
    grounding,
    matrix: evidenceMatrix,
    matches: evidenceMatches,
  };
  // Reference coverage and provenance credit are both required; unreferenced extra evidence cannot inflate precision.
  const stageWeights = config.stageWeights,
    denominator = Object.values(stageWeights).reduce((a, b) => a + b, 0);
  return {
    kind: 'internal',
    caseId: snapshot.caseId,
    snapshot,
    reference,
    assistant: { ...assistant, graph },
    topics,
    arguments: argumentsScore,
    evidence: evidenceScore,
    scores: {
      overall:
        (topics.fScore * stageWeights.D2T +
          argumentsScore.fScore * stageWeights.T2A +
          evidenceScore.fScore * stageWeights.A2E) /
        denominator,
      S_D2T: topics.fScore,
      S_T2A: argumentsScore.fScore,
      S_A2E: evidenceScore.fScore,
    },
    failures,
    configurationVersion: config.version,
  };
}
