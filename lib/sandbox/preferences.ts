import {
  canonicalJson,
  contentHash,
  exactKeys,
  list,
  member,
  object,
  parseArgument,
  parseEvidence,
  parseSnapshot,
  parseTopic,
  strings,
  text,
} from '../negotiation-graph';
import type { ModelAdapter } from './model';
import {
  CANDIDATE_GENERATOR_PROMPT,
  CRITIC_PROMPT_VERSION,
  PREFERENCE_JUDGE_PROMPT,
} from './prompts';
import { validateDatasetSplits } from './splits';
import {
  STAGES,
  type DatasetSplitManifest,
  type ExperimentConfig,
  type MappingCandidate,
  type MappingStage,
  type PreferenceContext,
  type PreferenceExample,
  type PreferenceMemory,
  type PreferenceRecord,
  type PreferenceTask,
  type CriticCalibration,
} from './types';

export function parseCandidate(
  value: unknown,
  expectedStage: MappingStage,
): MappingCandidate {
  const v = object(value, 'Candidate');
  const stage = member(v.stage, STAGES, 'Mapping stage');
  if (stage !== expectedStage)
    throw new Error('Candidate stage does not match the task.');
  const key =
    stage === 'D2T' ? 'topics' : stage === 'T2A' ? 'arguments' : 'evidence';
  exactKeys(v, ['stage', key], 'Candidate');
  const nodes = list(v[key], 'Candidate nodes');
  if (!nodes.length || nodes.length > 50)
    throw new Error('A candidate must contain 1–50 nodes.');
  const result: MappingCandidate =
    stage === 'D2T'
      ? { stage, topics: nodes.map(parseTopic) }
      : stage === 'T2A'
        ? { stage, arguments: nodes.map(parseArgument) }
        : { stage, evidence: nodes.map(parseEvidence) };
  const parsedNodes =
    result.stage === 'D2T'
      ? result.topics
      : result.stage === 'T2A'
        ? result.arguments
        : result.evidence;
  if (new Set(parsedNodes.map((node) => node.id)).size !== parsedNodes.length)
    throw new Error('Candidate node IDs must be unique.');
  return result;
}

export function parsePreferenceContext(
  value: unknown,
  stage: MappingStage,
): PreferenceContext {
  const v = object(value, 'Preference context');
  exactKeys(v, ['snapshot', 'topic', 'argument'], 'Preference context');
  const snapshot = parseSnapshot(v.snapshot);
  const topic = v.topic === undefined ? undefined : parseTopic(v.topic);
  const argument =
    v.argument === undefined ? undefined : parseArgument(v.argument);
  if (stage === 'T2A' && !topic) throw new Error('T2A requires a topic.');
  if (stage === 'A2E' && !argument)
    throw new Error('A2E requires an argument.');
  return {
    snapshot,
    ...(topic ? { topic } : {}),
    ...(argument ? { argument } : {}),
  };
}

export async function generatePreferenceTask(
  model: ModelAdapter,
  config: ExperimentConfig,
  input: {
    id: string;
    stage: MappingStage;
    context: PreferenceContext;
    split: 'preference_train' | 'critic_validation';
    timestamp: string;
  },
): Promise<PreferenceTask> {
  const stage = member(input.stage, STAGES, 'Mapping stage');
  member(
    input.split,
    ['preference_train', 'critic_validation'],
    'Annotation split',
  );
  const context = parsePreferenceContext(input.context, stage);
  const output = object(
    await model.complete({
      operation: 'candidate_generator',
      promptVersion: CRITIC_PROMPT_VERSION,
      system: CANDIDATE_GENERATOR_PROMPT,
      input: { stage, context },
      generation: config.generation,
    }),
  );
  const A = parseCandidate(output.A, stage),
    B = parseCandidate(output.B, stage);
  if (canonicalJson(A) === canonicalJson(B))
    throw new Error(
      'The Critic returned identical candidates; request a meaningful alternative.',
    );
  return {
    id: input.id,
    stage,
    context,
    split: input.split,
    candidates: { A, B },
    criticModel: model.identifier,
    promptVersion: CRITIC_PROMPT_VERSION,
    reasonTaxonomy: [...config.reasonTags],
    configurationVersion: config.version,
    createdAt: input.timestamp,
  };
}

export function createPreferenceRecord(
  task: PreferenceTask,
  value: unknown,
  config: ExperimentConfig,
  timestamp: string,
): PreferenceRecord {
  const v = object(value);
  exactKeys(
    v,
    [
      'id',
      'choice',
      'customCandidate',
      'reasonTags',
      'note',
      'annotatorId',
      'validation',
      'audit',
    ],
    'Preference annotation',
  );
  const choice = member(
    v.choice,
    ['A', 'B', 'TIE', 'NEITHER', 'CUSTOM'],
    'Preference choice',
  );
  const reasonTags = [...new Set(strings(v.reasonTags, 'Reason tags'))];
  if (
    reasonTags.some(
      (tag) => !(task.reasonTaxonomy ?? config.reasonTags).includes(tag),
    )
  )
    throw new Error('Unknown reason tag.');
  const customCandidate =
    choice === 'CUSTOM'
      ? parseCandidate(v.customCandidate, task.stage)
      : undefined;
  if (choice !== 'CUSTOM' && v.customCandidate !== undefined)
    throw new Error('Only CUSTOM may contain Candidate C.');
  const audit =
    v.audit === undefined
      ? undefined
      : member(
          v.audit,
          ['ACCEPT', 'MINOR_EDIT', 'MAJOR_EDIT', 'REJECT'],
          'Human audit',
        );
  const validation = member(
    v.validation,
    ['pending', 'validated'],
    'Validation status',
  );
  if (
    validation === 'validated' &&
    audit !== 'ACCEPT' &&
    audit !== 'MINOR_EDIT'
  )
    throw new Error(
      'Validated records require an ACCEPT or MINOR_EDIT human audit.',
    );
  const note = v.note === undefined ? undefined : text(v.note, 'Note', true);
  if (note && note.length > 1000)
    throw new Error('Keep notes below 1,000 characters.');
  return {
    id: text(v.id, 'Record ID'),
    task: structuredClone(task),
    choice,
    ...(customCandidate ? { customCandidate } : {}),
    reasonTags,
    ...(note ? { note } : {}),
    annotatorId: text(v.annotatorId, 'Annotator ID'),
    validation,
    ...(audit ? { audit } : {}),
    createdAt: timestamp,
  };
}

export async function buildPreferenceMemory(
  records: PreferenceRecord[],
  manifest: DatasetSplitManifest,
  config: ExperimentConfig,
  timestamp: string,
): Promise<PreferenceMemory> {
  validateDatasetSplits(manifest);
  const collections: PreferenceMemory['collections'] = {
    D2T: [],
    T2A: [],
    A2E: [],
  };
  const ids = new Set<string>();
  for (const record of [...records].sort((a, b) => a.id.localeCompare(b.id))) {
    if (ids.has(record.id)) throw new Error('Duplicate preference record.');
    ids.add(record.id);
    const { task } = record;
    const snapshot = parseSnapshot(task.context.snapshot);
    const entry = manifest.entries.find((e) => e.caseId === snapshot.caseId);
    if (
      !entry ||
      entry.scenarioId !== snapshot.scenarioId ||
      entry.sessionId !== snapshot.sessionId ||
      entry.split !== task.split
    )
      throw new Error('Preference provenance does not match the dataset.');
    if (task.split !== 'preference_train' || record.validation !== 'validated')
      continue;
    const validated = createPreferenceRecord(
      task,
      {
        id: record.id,
        choice: record.choice,
        customCandidate: record.customCandidate,
        reasonTags: record.reasonTags,
        note: record.note,
        annotatorId: record.annotatorId,
        validation: record.validation,
        audit: record.audit,
      },
      config,
      record.createdAt,
    );
    const context = parsePreferenceContext(task.context, task.stage);
    const A = parseCandidate(task.candidates.A, task.stage),
      B = parseCandidate(task.candidates.B, task.stage);
    const pairs: [MappingCandidate, MappingCandidate][] =
      validated.choice === 'A'
        ? [[A, B]]
        : validated.choice === 'B'
          ? [[B, A]]
          : validated.customCandidate
            ? [
                [validated.customCandidate, A],
                [validated.customCandidate, B],
              ]
            : [];
    for (const [preferred, rejected] of pairs)
      collections[task.stage].push({
        stage: task.stage,
        context,
        preferred,
        rejected,
        reasonTags: [...validated.reasonTags],
        ...(validated.note ? { reason: validated.note } : {}),
        ...(validated.customCandidate
          ? { humanCorrection: validated.customCandidate }
          : {}),
        provenance: {
          recordId: record.id,
          taskId: task.id,
          caseId: snapshot.caseId,
          scenarioId: snapshot.scenarioId,
          sessionId: snapshot.sessionId,
          split: 'preference_train',
          annotatorId: record.annotatorId,
        },
      });
  }
  return {
    version: `memory-${await contentHash(collections)}`,
    createdAt: timestamp,
    collections,
  };
}

export interface PreferenceRetriever {
  retrieve(
    examples: PreferenceExample[],
    query: string,
    limit: number,
  ): PreferenceExample[];
}
export class LexicalPreferenceRetriever implements PreferenceRetriever {
  retrieve(examples: PreferenceExample[], query: string, limit: number) {
    const terms = new Set(query.toLowerCase().match(/[a-z0-9]+/g) || []);
    const ranked = examples.map((example, index) => ({
      example,
      index,
      score: (
        canonicalJson(example.context)
          .toLowerCase()
          .match(/[a-z0-9]+/g) || []
      ).filter((term) => terms.has(term)).length,
    }));
    return ranked
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .slice(0, limit)
      .map(({ example }) => structuredClone(example));
  }
}
export function retrievePreferenceExamples(
  memory: PreferenceMemory,
  stage: MappingStage,
  context: PreferenceContext,
  limit: number,
  retriever: PreferenceRetriever = new LexicalPreferenceRetriever(),
) {
  const eligible = memory.collections[stage].filter(
    (example) =>
      example.stage === stage &&
      example.provenance.split === 'preference_train' &&
      example.provenance.scenarioId !== context.snapshot.scenarioId &&
      example.provenance.sessionId !== context.snapshot.sessionId,
  );
  return retriever.retrieve(eligible, canonicalJson(context), limit);
}
export function buildCriticContext(
  memory: PreferenceMemory,
  context: PreferenceContext,
  config: ExperimentConfig,
) {
  return STAGES.flatMap((stage) =>
    retrievePreferenceExamples(
      memory,
      stage,
      context,
      config.retrievalLimitPerStage,
    ),
  );
}

export async function calibrateCritic(
  model: ModelAdapter,
  records: PreferenceRecord[],
  config: ExperimentConfig,
  manifest: DatasetSplitManifest,
  timestamp = new Date().toISOString(),
): Promise<CriticCalibration> {
  validateDatasetSplits(manifest);
  for (const record of records) {
    const snapshot = parseSnapshot(record.task.context.snapshot);
    const entry = manifest.entries.find((e) => e.caseId === snapshot.caseId);
    if (
      !entry ||
      entry.split !== record.task.split ||
      entry.scenarioId !== snapshot.scenarioId ||
      entry.sessionId !== snapshot.sessionId
    )
      throw new Error('Calibration provenance does not match the dataset.');
  }
  const eligible = records.filter(
    (record) =>
      record.task.split === 'critic_validation' &&
      record.validation === 'validated' &&
      ['ACCEPT', 'MINOR_EDIT'].includes(record.audit ?? ''),
  );
  const memory = await buildPreferenceMemory(
    records,
    manifest,
    config,
    timestamp,
  );
  const comparisons: CriticCalibration['comparisons'] = [];
  let excluded = 0;
  for (const record of eligible) {
    if (!['A', 'B', 'TIE'].includes(record.choice)) {
      excluded++;
      continue;
    }
    const task = record.task;
    const context = parsePreferenceContext(task.context, task.stage);
    const demonstrations = retrievePreferenceExamples(
      memory,
      task.stage,
      context,
      config.retrievalLimitPerStage,
    );
    const predict = async (examples: PreferenceExample[]) => {
      const response = object(
        await model.complete({
          operation: 'preference_judge',
          promptVersion: CRITIC_PROMPT_VERSION,
          system: PREFERENCE_JUDGE_PROMPT,
          input: {
            stage: task.stage,
            context,
            demonstrations: examples,
            candidates: {
              A: parseCandidate(task.candidates.A, task.stage),
              B: parseCandidate(task.candidates.B, task.stage),
            },
          },
          generation: config.generation,
        }),
      );
      return member(
        response.choice,
        ['A', 'B', 'TIE', 'UNCERTAIN'],
        'Critic prediction',
      );
    };
    const baselinePredicted = await predict([]);
    const predicted = demonstrations.length
      ? await predict(demonstrations)
      : baselinePredicted;
    comparisons.push({
      recordId: record.id,
      stage: task.stage,
      expected: record.choice,
      predicted,
      agrees: predicted === record.choice,
      baselinePredicted,
      demonstrationRecordIds: [
        ...new Set(demonstrations.map((d) => d.provenance.recordId)),
      ],
    });
  }
  const agreement = comparisons.length
    ? comparisons.filter((c) => c.agrees).length / comparisons.length
    : null;
  const baselineAgreement = comparisons.length
    ? comparisons.filter((c) => c.baselinePredicted === c.expected).length /
      comparisons.length
    : null;
  const byStage = Object.fromEntries(
    STAGES.map((stage) => {
      const rows = comparisons.filter((c) => c.stage === stage);
      return [
        stage,
        {
          count: rows.length,
          agreement: rows.length
            ? rows.filter((c) => c.agrees).length / rows.length
            : null,
          baselineAgreement: rows.length
            ? rows.filter((c) => c.baselinePredicted === c.expected).length /
              rows.length
            : null,
        },
      ];
    }),
  ) as CriticCalibration['byStage'];
  const payload = {
    createdAt: timestamp,
    modelIdentifier: model.identifier,
    promptVersion: CRITIC_PROMPT_VERSION,
    memoryVersion: memory.version,
    configurationHash: await contentHash(config),
    datasetVersion: manifest.version,
    agreement,
    baselineAgreement,
    byStage,
    comparisons,
    excluded,
    threshold: config.criticAgreementThreshold,
    passed:
      agreement === null || config.criticAgreementThreshold === null
        ? null
        : agreement >= config.criticAgreementThreshold,
  };
  return { id: `calibration-${await contentHash(payload)}`, ...payload };
}
