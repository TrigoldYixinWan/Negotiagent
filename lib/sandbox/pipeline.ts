import { contentHash } from '../negotiation-graph';
import { generateAssistantGraph } from '../task-graph';
import { defaultAssistantSkill, type AssistantSkill } from '../assistant-skill';
import { validateConfig } from './config';
import { evaluateGraphs, type EvidenceRelationJudge } from './evaluation';
import { toOptimizerFeedback } from './feedback';
import type { ArgumentMatcher, TopicMatcher } from './matching';
import { CachedModelAdapter, type ModelAdapter } from './model';
import { buildCriticContext, buildPreferenceMemory } from './preferences';
import { CRITIC_PROMPT_VERSION } from './prompts';
import { ReferenceBuilder, verifyReferenceIntegrity } from './reference';
import { assertCaseMembership } from './splits';
import type { ResearchStore } from './store';
import type { EvaluationMode, ExperimentConfig, ExperimentRun } from './types';

export async function runSandbox(input: {
  store: ResearchStore;
  caseId: string;
  runId: string;
  timestamp: string;
  mode: EvaluationMode;
  config: ExperimentConfig;
  critic: ModelAdapter;
  assistant: ModelAdapter;
  topicMatcher: TopicMatcher;
  argumentMatcher: ArgumentMatcher;
  evidenceJudge: EvidenceRelationJudge;
  skill?: AssistantSkill;
  baselineRunId?: string;
  evaluatorIdentifier?: string;
}): Promise<ExperimentRun> {
  const { store, caseId, runId, timestamp, mode } = input;
  const config = validateConfig(input.config),
    manifest = await store.getDataset();
  const stored = await store.loadCase(caseId, mode),
    snapshot = assertCaseMembership(stored, manifest, mode);
  if (!['sandbox_dev', 'final_test'].includes(stored.split))
    throw new Error(
      'Assistant evaluation requires a sandbox_dev or explicitly selected final_test case.',
    );
  const skill = input.skill ?? (await defaultAssistantSkill());
  await store.putSkill(skill);
  const configurationHash = await contentHash(config);
  const modelIdentifier = `assistant:${input.assistant.identifier};critic:${input.critic.identifier}`;
  const evaluatorIdentifier =
    input.evaluatorIdentifier ??
    `${input.topicMatcher.constructor.name}:${input.argumentMatcher.constructor.name}:${input.evidenceJudge.constructor.name}`;
  const baseline = input.baselineRunId
    ? await store.getRun(input.baselineRunId, mode)
    : null;
  if (input.baselineRunId && !baseline)
    throw new Error('Baseline run not found.');
  if (
    baseline &&
    (mode !== 'development' ||
      stored.split !== 'sandbox_dev' ||
      baseline.manifest.mode !== 'development')
  )
    throw new Error(
      'Skill iteration comparisons are limited to development cases.',
    );
  if (
    baseline &&
    (baseline.manifest.caseId !== caseId ||
      baseline.manifest.snapshotHash !== (await contentHash(snapshot)) ||
      baseline.manifest.configurationHash !== configurationHash ||
      baseline.manifest.modelIdentifier !== modelIdentifier ||
      baseline.manifest.evaluatorIdentifier !== evaluatorIdentifier ||
      baseline.manifest.criticPromptVersion !== CRITIC_PROMPT_VERSION)
  )
    throw new Error(
      'Comparison must use the same case, configuration, models and evaluator versions as the baseline.',
    );
  let reference;
  if (baseline) {
    reference = await store.getReference(baseline.manifest.referenceVersion);
    if (!reference) throw new Error('Baseline reference not found.');
  } else {
    const memory = await buildPreferenceMemory(
      await store.listPreferences(),
      manifest,
      config,
      timestamp,
    );
    await store.putMemory(memory);
    const critic = new CachedModelAdapter(input.critic, store.cache);
    reference = await new ReferenceBuilder(critic, config).build(
      {
        snapshot,
        demonstrations: buildCriticContext(memory, { snapshot }, config),
        preferenceMemoryVersion: memory.version,
      },
      timestamp,
    );
    await store.putReference(reference);
  }
  // A persistence round trip is mandatory before even generating the task response.
  const persisted = await store.getReference(reference.id);
  if (!persisted)
    throw new Error('Reference must be persisted before Assistant evaluation.');
  await verifyReferenceIntegrity(persisted);
  if (persisted.snapshotHash !== (await contentHash(snapshot)))
    throw new Error('Reference snapshot hash mismatch.');
  const assistant = await generateAssistantGraph(
    snapshot,
    new CachedModelAdapter(input.assistant, store.cache),
    config,
    skill,
  );
  const report = await evaluateGraphs({
    snapshot,
    reference: persisted,
    assistant,
    config,
    topicMatcher: input.topicMatcher,
    argumentMatcher: input.argumentMatcher,
    evidenceJudge: input.evidenceJudge,
  });
  const run: ExperimentRun = {
    manifest: {
      runId,
      assistantSkillVersion: assistant.skillVersion,
      criticPromptVersion: CRITIC_PROMPT_VERSION,
      preferenceMemoryVersion: reference.preferenceMemoryVersion,
      referenceVersion: reference.id,
      datasetSplitVersion: manifest.version,
      configurationVersion: config.version,
      configurationHash,
      snapshotHash: await contentHash(snapshot),
      caseId,
      mode,
      modelIdentifier,
      evaluatorIdentifier,
      ...(baseline ? { baselineRunId: baseline.manifest.runId } : {}),
      generation: structuredClone(config.generation),
      timestamp,
    },
    report,
    feedback: toOptimizerFeedback(report),
  };
  await store.putRun(run);
  return run;
}
