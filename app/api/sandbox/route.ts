import { getBindings } from '@/db/bindings';
import {
  createAssistantSkill,
  defaultAssistantSkill,
} from '@/lib/assistant-skill';
import { resolveLlmConfig } from '@/lib/llm-config';
import { member, object, parseSnapshot, text } from '@/lib/negotiation-graph';
import { authorizeSandbox } from '@/lib/sandbox/access';
import { DEMO_CONFIG, validateConfig } from '@/lib/sandbox/config';
import { D1ResearchStore } from '@/lib/sandbox/d1-store';
import {
  DeterministicEvidenceJudge,
  ModelEvidenceRelationJudge,
} from '@/lib/sandbox/evaluation';
import {
  createMockModel,
  createSyntheticFixture,
  FIXTURE_CASE_ID,
  syntheticGraph,
} from '@/lib/sandbox/fixtures';
import { DeterministicMatcher, ModelNodeMatcher } from '@/lib/sandbox/matching';
import {
  CachedModelAdapter,
  OpenAICompatibleModelAdapter,
} from '@/lib/sandbox/model';
import { runSandbox } from '@/lib/sandbox/pipeline';
import { generateAssistantGraph } from '@/lib/task-graph';
import {
  buildPreferenceMemory,
  calibrateCritic,
  createPreferenceRecord,
  generatePreferenceTask,
} from '@/lib/sandbox/preferences';
import {
  STAGES,
  type DatasetSplitManifest,
  type ExperimentConfig,
  type StoredCase,
} from '@/lib/sandbox/types';

export const runtime = 'edge';
const reply = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { 'cache-control': 'no-store' } });

export async function GET(request: Request) {
  const { db, runtime } = getBindings();
  const denied = await authorizeSandbox(request, runtime);
  if (denied) return denied;
  const store = new D1ResearchStore(db),
    runId = new URL(request.url).searchParams.get('runId');
  if (runId) {
    try {
      const mode =
        new URL(request.url).searchParams.get('mode') === 'final-evaluation'
          ? 'final-evaluation'
          : 'development';
      const run = await store.getRun(runId, mode);
      return run ? reply(run) : reply({ error: 'Run not found.' }, 404);
    } catch {
      return reply(
        { error: 'This run requires explicit final-evaluation mode.' },
        403,
      );
    }
  }
  const dataset = await store.getDataset();
  return reply({
    cases: dataset.entries.filter((e) => e.split !== 'final_test'),
    datasetVersion: dataset.version,
    reasonTags: DEMO_CONFIG.reasonTags,
    preferenceCount: (await store.listPreferences()).length,
    realModelConfigured: Boolean(runtime.LLM_API_URL && runtime.LLM_API_KEY),
    skills: [
      await defaultAssistantSkill(),
      ...(await store.listSkills()).filter((s) => s.parentId !== null),
    ],
    calibrations: await store.listCalibrations(),
    runs: await store.listRuns(),
    referenceAudits: await store.listReferenceAudits(),
  });
}

export async function POST(request: Request) {
  const { db, runtime } = getBindings();
  const denied = await authorizeSandbox(request, runtime);
  if (denied) return denied;
  try {
    const raw = await request.text();
    if (raw.length > 2_000_000)
      return reply({ error: 'Sandbox requests are limited to 2 MB.' }, 413);
    const body = object(JSON.parse(raw)),
      action = text(body.action, 'Action'),
      store = new D1ResearchStore(db),
      timestamp = new Date().toISOString();
    const config = validateConfig(
      body.config
        ? (body.config as ExperimentConfig)
        : structuredClone(DEMO_CONFIG),
    );
    const mode =
      body.mode === 'final-evaluation' ? 'final-evaluation' : 'development';
    const isReal = body.engine === 'real';
    const modelConfig = isReal ? resolveLlmConfig({}, runtime) : null;
    if (isReal && !modelConfig)
      throw new Error(
        'Configure the existing server LLM endpoint, key and model to use real mode.',
      );
    const model = new CachedModelAdapter(
      modelConfig
        ? new OpenAICompatibleModelAdapter(modelConfig)
        : createMockModel(),
      store.cache,
    );
    if (action === 'bootstrap') {
      const fixture = await createSyntheticFixture();
      await store.registerCases(fixture.cases, fixture.manifest);
      const recorded = new Set(
        (await store.listPreferences()).map((r) => r.task.id),
      );
      for (const record of fixture.records) {
        if (!(await store.getTask(record.task.id)))
          await store.putTask(record.task);
        if (!recorded.has(record.task.id)) await store.putPreference(record);
      }
      return reply({
        message: 'Synthetic fixtures and human preference examples are ready.',
      });
    }
    if (action === 'import') {
      const manifest = body.manifest as DatasetSplitManifest;
      if (!Array.isArray(body.cases)) throw new Error('Case list is required.');
      const cases: StoredCase[] = body.cases.map((value) => {
        const c = object(value);
        const snapshot = parseSnapshot(c.snapshot);
        const split = member(
          c.split,
          [
            'preference_train',
            'critic_validation',
            'sandbox_dev',
            'final_test',
          ],
          'Dataset split',
        );
        if (split === 'final_test' && mode !== 'final-evaluation')
          throw new Error('final_test import requires final-evaluation mode.');
        const future = Array.isArray(c.futureTurns) ? c.futureTurns : [];
        const futureTurns = future.map((value) => {
          const turn = object(value);
          if (
            typeof turn.index !== 'number' ||
            !Number.isSafeInteger(turn.index) ||
            turn.index <= snapshot.asOfTurn ||
            typeof turn.text !== 'string'
          )
            throw new Error(
              'Future dialogue must remain strictly after the snapshot cutoff.',
            );
          return {
            index: turn.index,
            role: member(
              turn.role,
              ['user', 'assistant', 'counterparty'],
              'Future role',
            ),
            text: turn.text,
          };
        });
        return { snapshot, split, futureTurns };
      });
      await store.registerCases(cases, manifest, mode);
      return reply({ message: 'Cases registered with immutable snapshots.' });
    }
    if (action === 'next' || action === 'targets') {
      const stage = member(body.stage, STAGES, 'Preference stage'),
        stored = await store.loadCase(
          text(body.caseId ?? 'synthetic-water-train', 'Case ID'),
          'development',
        );
      const split = member(
        stored.split,
        ['preference_train', 'critic_validation'],
        'Annotation split',
      );
      if (!isReal && !stored.snapshot.caseId.startsWith('synthetic-water-'))
        throw new Error('Mock mode accepts only the bundled synthetic cases.');
      const graph =
        stage === 'D2T'
          ? null
          : isReal
            ? (await generateAssistantGraph(stored.snapshot, model, config))
                .graph
            : syntheticGraph(stored.snapshot);
      if (action === 'targets')
        return reply({
          topics: graph?.topics ?? [],
          arguments: graph?.arguments ?? [],
        });
      const topic =
          graph?.topics.find((t) => t.id === body.topicId) ||
          (!body.topicId ? graph?.topics[0] : undefined),
        argument =
          graph?.arguments.find((a) => a.id === body.argumentId) ||
          (!body.argumentId ? graph?.arguments[0] : undefined);
      if ((stage === 'T2A' && !topic) || (stage === 'A2E' && !argument))
        throw new Error('Select a valid target from this case.');
      const task = await generatePreferenceTask(model, config, {
        id: crypto.randomUUID(),
        stage,
        context: {
          snapshot: stored.snapshot,
          ...(stage === 'T2A'
            ? { topic }
            : stage === 'A2E'
              ? { argument }
              : {}),
        },
        split,
        timestamp,
      });
      await store.putTask(task);
      return reply({ task });
    }
    if (action === 'annotate') {
      const task = await store.getTask(text(body.taskId, 'Task ID'));
      if (!task) throw new Error('Preference task not found.');
      const annotation = object(body.annotation);
      const record = createPreferenceRecord(
        task,
        { ...annotation, id: crypto.randomUUID() },
        config,
        timestamp,
      );
      await store.putPreference(record);
      return reply({ recordId: record.id, message: 'Preference saved.' });
    }
    if (action === 'memory') {
      const memory = await buildPreferenceMemory(
        await store.listPreferences(),
        await store.getDataset(),
        config,
        timestamp,
      );
      await store.putMemory(memory);
      return reply({
        version: memory.version,
        memory,
        counts: Object.fromEntries(
          STAGES.map((stage) => [stage, memory.collections[stage].length]),
        ),
      });
    }
    if (action === 'calibrate') {
      const records = await store.listPreferences(),
        dataset = await store.getDataset();
      const memory = await buildPreferenceMemory(
        records,
        dataset,
        config,
        timestamp,
      );
      await store.putMemory(memory);
      const calibration = await calibrateCritic(
        model,
        records,
        config,
        dataset,
        timestamp,
      );
      await store.putCalibration(calibration);
      return reply(calibration);
    }
    if (action === 'save_skill') {
      await store.putSkill(await defaultAssistantSkill());
      const skill = await createAssistantSkill(body.skill, timestamp);
      if (!skill.parentId) throw new Error('Select a parent Skill version.');
      await store.putSkill(skill);
      return reply({ skill });
    }
    if (action === 'read_run') {
      const run = await store.getRun(text(body.runId, 'Run ID'), mode);
      if (!run) throw new Error('Run not found.');
      return reply(run);
    }
    if (action === 'audit_reference') {
      const run = await store.getRun(text(body.runId, 'Run ID'), 'development');
      if (!run) throw new Error('Development run not found.');
      const reviewer = text(body.reviewer, 'Reviewer'),
        note = text(body.note, 'Audit note', true);
      if (reviewer.length > 120 || note.length > 2000)
        throw new Error('Audit text is too long.');
      const audit = {
        id: crypto.randomUUID(),
        runId: run.manifest.runId,
        referenceId: run.manifest.referenceVersion,
        decision: member(
          body.decision,
          ['ACCEPT', 'MINOR_EDIT', 'MAJOR_EDIT', 'REJECT'],
          'Reference audit',
        ),
        reviewer,
        note,
        createdAt: timestamp,
      };
      await store.putReferenceAudit(audit);
      return reply({ audit });
    }
    if (action === 'run') {
      const caseId = text(body.caseId ?? FIXTURE_CASE_ID, 'Case ID');
      if (!isReal && caseId !== FIXTURE_CASE_ID)
        throw new Error(
          'Mock evaluation accepts only the bundled synthetic development case.',
        );
      const matcher = isReal
        ? new ModelNodeMatcher(model, config)
        : new DeterministicMatcher(config.mockSynonyms);
      await store.putSkill(await defaultAssistantSkill());
      const skill = body.skillId
        ? await store.getSkill(text(body.skillId, 'Skill ID'))
        : undefined;
      if (body.skillId && !skill) throw new Error('Skill version not found.');
      const run = await runSandbox({
        store,
        caseId,
        runId: crypto.randomUUID(),
        timestamp,
        mode,
        config,
        critic: model,
        skill: skill ?? undefined,
        baselineRunId: body.baselineRunId
          ? text(body.baselineRunId, 'Baseline run ID')
          : undefined,
        evaluatorIdentifier: `${isReal ? model.cacheIdentity : 'fixture'}:graph-evaluator-v1`,
        assistant: modelConfig
          ? new OpenAICompatibleModelAdapter(modelConfig)
          : createMockModel(body.variant === 'flawed' ? 'flawed' : 'good'),
        topicMatcher: matcher,
        argumentMatcher: matcher,
        evidenceJudge: isReal
          ? new ModelEvidenceRelationJudge(model, config)
          : new DeterministicEvidenceJudge(config),
      });
      return reply(run);
    }
    return reply({ error: 'Unknown Sandbox operation.' }, 400);
  } catch (error) {
    return reply(
      {
        error:
          error instanceof Error ? error.message : 'Sandbox operation failed.',
      },
      400,
    );
  }
}
