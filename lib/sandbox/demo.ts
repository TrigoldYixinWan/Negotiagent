import { DEMO_CONFIG } from './config';
import { DeterministicEvidenceJudge } from './evaluation';
import {
  createMockModel,
  createSyntheticFixture,
  FIXTURE_CASE_ID,
  FIXTURE_TIMESTAMP,
} from './fixtures';
import { DeterministicMatcher } from './matching';
import { runSandbox } from './pipeline';
import { buildPreferenceMemory, calibrateCritic } from './preferences';
import { MemoryResearchStore } from './store';

export async function runMockDemo() {
  const fixture = await createSyntheticFixture(),
    store = new MemoryResearchStore();
  await store.registerCases(fixture.cases, fixture.manifest);
  for (const record of fixture.records) {
    await store.putTask(record.task);
    await store.putPreference(record);
  }
  const memory = await buildPreferenceMemory(
    fixture.records,
    fixture.manifest,
    DEMO_CONFIG,
    FIXTURE_TIMESTAMP,
  );
  const matcher = new DeterministicMatcher(DEMO_CONFIG.mockSynonyms),
    judge = new DeterministicEvidenceJudge(DEMO_CONFIG);
  const runs = [];
  for (const variant of ['good', 'flawed'] as const)
    runs.push(
      await runSandbox({
        store,
        caseId: FIXTURE_CASE_ID,
        runId: `fixture-${variant}`,
        timestamp: FIXTURE_TIMESTAMP,
        mode: 'development',
        config: DEMO_CONFIG,
        critic: createMockModel(),
        assistant: createMockModel(variant),
        topicMatcher: matcher,
        argumentMatcher: matcher,
        evidenceJudge: judge,
      }),
    );
  const calibration = await calibrateCritic(
    createMockModel(),
    fixture.records,
    DEMO_CONFIG,
    fixture.manifest,
  );
  return { memory, calibration, runs };
}
