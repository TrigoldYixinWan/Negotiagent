import {
  canonicalJson,
  contentHash,
  exactKeys,
  list,
  object,
  parseArgument,
  parseEvidence,
  parseMappingGraph,
  parseSnapshot,
  parseTopic,
  strings,
  text,
  type MappingGraph,
} from '../negotiation-graph';
import { verifyEvidenceSource } from './evaluation';
import type { ModelAdapter } from './model';
import { parseCandidate, parsePreferenceContext } from './preferences';
import { CRITIC_PROMPT_VERSION, REFERENCE_BUILDER_PROMPT } from './prompts';
import type {
  CaseSnapshot,
  ExperimentConfig,
  PreferenceExample,
  ReferenceGraph,
  ReferenceNode,
} from './types';

// Deliberately no AssistantGraph, repository, report or arbitrary context field.
export type ReferenceBuilderInput = {
  snapshot: CaseSnapshot;
  demonstrations: PreferenceExample[];
  preferenceMemoryVersion: string;
};

function validatedInput(value: ReferenceBuilderInput): ReferenceBuilderInput {
  const v = object(value);
  exactKeys(
    v,
    ['snapshot', 'demonstrations', 'preferenceMemoryVersion'],
    'ReferenceBuilder input',
  );
  const snapshot = parseSnapshot(v.snapshot);
  if (
    typeof v.preferenceMemoryVersion !== 'string' ||
    !v.preferenceMemoryVersion
  )
    throw new Error('Preference memory version is required.');
  const demonstrations = list(v.demonstrations, 'Demonstrations').map(
    (item) => {
      const e = object(item),
        p = object(e.provenance);
      exactKeys(
        e,
        [
          'stage',
          'context',
          'preferred',
          'rejected',
          'reasonTags',
          'reason',
          'humanCorrection',
          'provenance',
        ],
        'Demonstration',
      );
      if (
        p.split !== 'preference_train' ||
        p.scenarioId === snapshot.scenarioId ||
        p.sessionId === snapshot.sessionId
      )
        throw new Error(
          'Reference demonstrations must be isolated training examples.',
        );
      const stage = e.stage as PreferenceExample['stage'];
      const context = parsePreferenceContext(e.context, stage);
      if (
        context.snapshot.caseId !== p.caseId ||
        context.snapshot.scenarioId !== p.scenarioId ||
        context.snapshot.sessionId !== p.sessionId
      )
        throw new Error('Demonstration provenance is inconsistent.');
      // Rebuild every model-visible object; unrecognized metadata never enters a model request.
      const example: PreferenceExample = {
        stage,
        context,
        preferred: parseCandidate(e.preferred, stage),
        rejected: parseCandidate(e.rejected, stage),
        reasonTags: strings(e.reasonTags, 'Reason tags'),
        ...(e.reason === undefined ? {} : { reason: text(e.reason, 'Human preference reason') }),
        provenance: {
          recordId: String(p.recordId),
          taskId: String(p.taskId),
          caseId: context.snapshot.caseId,
          scenarioId: context.snapshot.scenarioId,
          sessionId: context.snapshot.sessionId,
          split: 'preference_train',
          annotatorId: String(p.annotatorId),
        },
      };
      if (e.humanCorrection !== undefined)
        example.humanCorrection = parseCandidate(e.humanCorrection, stage);
      return example;
    },
  );
  return {
    snapshot,
    demonstrations,
    preferenceMemoryVersion: v.preferenceMemoryVersion,
  };
}

function criteria<T extends { id: string }>(
  nodes: T[],
  value: unknown,
  parse: (v: unknown) => T,
): ReferenceNode<T>[] {
  const rows = list(value, 'Reference criteria').map((item) => object(item));
  if (
    rows.length !== nodes.length ||
    new Set(rows.map((r) => r.nodeId)).size !== rows.length ||
    rows.some((r) => !nodes.some((n) => n.id === r.nodeId))
  )
    throw new Error(
      'Reference criteria must cover every canonical node exactly once.',
    );
  return nodes.map((canonical) => {
    const row = rows.find((r) => r.nodeId === canonical.id)!;
    if (
      typeof row.required !== 'boolean' ||
      typeof row.importance !== 'number' ||
      !Number.isFinite(row.importance) ||
      row.importance <= 0
    )
      throw new Error(
        'Reference required flag and positive importance are mandatory.',
      );
    const provenance = object(row.provenance);
    const alternatives = list(
      row.acceptableAlternatives,
      'Acceptable alternatives',
    ).map(parse);
    if (alternatives.some((n) => n.id !== canonical.id))
      throw new Error(
        'Alternatives must preserve the canonical node identity.',
      );
    return {
      canonical,
      acceptableAlternatives: alternatives,
      required: row.required,
      importance: row.importance,
      provenance: {
        source: 'model',
        documentIds: strings(provenance.documentIds, 'Provenance documents'),
        chunkIds: strings(provenance.chunkIds, 'Provenance chunks'),
      },
    };
  });
}
function validateReferenceLinks(graph: MappingGraph, snapshot: CaseSnapshot) {
  if (
    graph.documents.some(
      (d) =>
        !snapshot.documents.some((s) => canonicalJson(s) === canonicalJson(d)),
    )
  )
    throw new Error('Reference documents must match snapshot provenance.');
  const topicIds = new Set(graph.topics.map((t) => t.id)),
    argumentIds = new Set(graph.arguments.map((a) => a.id)),
    evidenceIds = new Set(graph.evidence.map((e) => e.id)),
    opponentIds = new Set(graph.opponentScenarios.map((o) => o.id));
  if (
    graph.topics.some((t) =>
      t.documentIds.some((id) => !snapshot.documents.some((d) => d.id === id)),
    ) ||
    graph.arguments.some(
      (a) =>
        !a.topicIds.length ||
        a.topicIds.some((id) => !topicIds.has(id)) ||
        a.evidenceIds.some((id) => !evidenceIds.has(id)) ||
        a.opponentScenarioIds.some((id) => !opponentIds.has(id)),
    ) ||
    graph.opponentScenarios.some((o) =>
      o.topicIds.some((id) => !topicIds.has(id)),
    ) ||
    graph.argumentRelations.some(
      (e) => !argumentIds.has(e.from) || !argumentIds.has(e.to),
    )
  )
    throw new Error('Reference graph contains dangling relationships.');
  for (const e of graph.evidence)
    if (
      verifyEvidenceSource(e, snapshot) ||
      !graph.arguments.some(
        (a) => a.id === e.targetArgumentId && a.evidenceIds.includes(e.id),
      )
    )
      throw new Error(
        'Reference evidence must be source traceable and linked to its target.',
      );
}

export class ReferenceBuilder {
  constructor(
    private readonly model: ModelAdapter,
    private readonly config: ExperimentConfig,
  ) {}
  async build(
    input: ReferenceBuilderInput,
    timestamp: string,
  ): Promise<ReferenceGraph> {
    const clean = validatedInput(input);
    const output = object(
      await this.model.complete({
        operation: 'reference_builder',
        promptVersion: CRITIC_PROMPT_VERSION,
        system: REFERENCE_BUILDER_PROMPT,
        input: clean,
        generation: this.config.generation,
      }),
    );
    const graph = parseMappingGraph(output.graph);
    validateReferenceLinks(graph, clean.snapshot);
    const topics = criteria(graph.topics, output.topics, parseTopic),
      argumentsList = criteria(
        graph.arguments,
        output.arguments,
        parseArgument,
      ),
      evidence = criteria(graph.evidence, output.evidence, parseEvidence);
    for (const group of [topics, argumentsList, evidence])
      for (const item of group) {
        if (
          item.provenance.documentIds.some(
            (id) => !clean.snapshot.documents.some((d) => d.id === id),
          ) ||
          item.provenance.chunkIds.some(
            (id) => !clean.snapshot.chunks.some((c) => c.id === id),
          )
        )
          throw new Error('Invalid reference criterion provenance.');
      }
    for (const item of topics)
      for (const alternate of item.acceptableAlternatives)
        validateReferenceLinks(
          {
            ...graph,
            topics: graph.topics.map((n) =>
              n.id === item.canonical.id ? alternate : n,
            ),
          },
          clean.snapshot,
        );
    for (const item of argumentsList)
      for (const alternate of item.acceptableAlternatives)
        validateReferenceLinks(
          {
            ...graph,
            arguments: graph.arguments.map((n) =>
              n.id === item.canonical.id ? alternate : n,
            ),
          },
          clean.snapshot,
        );
    for (const item of evidence)
      for (const alternate of item.acceptableAlternatives)
        validateReferenceLinks(
          {
            ...graph,
            evidence: graph.evidence.map((n) =>
              n.id === item.canonical.id ? alternate : n,
            ),
          },
          clean.snapshot,
        );
    const payload = {
      kind: 'reference' as const,
      caseId: clean.snapshot.caseId,
      snapshotHash: await contentHash(clean.snapshot),
      graph,
      topics,
      arguments: argumentsList,
      evidence,
      criticModel: this.model.identifier,
      criticPromptVersion: CRITIC_PROMPT_VERSION,
      preferenceMemoryVersion: clean.preferenceMemoryVersion,
      createdAt: timestamp,
    };
    const hash = await contentHash(payload);
    return { ...payload, id: `reference-${hash}`, contentHash: hash };
  }
}

export async function verifyReferenceIntegrity(reference: ReferenceGraph) {
  const { id, contentHash: hash, ...payload } = reference;
  if ((await contentHash(payload)) !== hash || id !== `reference-${hash}`)
    throw new Error('Reference integrity check failed.');
}
