import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Local-only, explicit synthetic writes. Credentials are never printed.
const origin = process.env.RESEARCH_SMOKE_ORIGIN || 'http://localhost:3000';
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname))
  throw new Error('Smoke checks are limited to a local preview.');
const vars = process.env.SANDBOX_RESEARCH_TOKEN
  ? ''
  : await readFile(new URL('../.dev.vars', import.meta.url), 'utf8');
const token =
  process.env.SANDBOX_RESEARCH_TOKEN ||
  vars.match(/^SANDBOX_RESEARCH_TOKEN\s*=\s*"?([^"\r\n]+)/m)?.[1];
if (!token) throw new Error('Configure a local researcher token.');
async function api(body) {
  const response = await fetch(`${origin}/api/sandbox`, {
    method: body ? 'POST' : 'GET',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
  return result;
}
await api({ action: 'bootstrap' });
const state = await api();
const calibration = await api({ action: 'calibrate', engine: 'mock' });
assert.equal(calibration.agreement, 1);
assert.equal(calibration.baselineAgreement, 1); // Fixed fixture, not evidence of learning.
const baseline = await api({
  action: 'run',
  engine: 'mock',
  caseId: 'synthetic-water-dev',
  skillId: state.skills[0].id,
});
const saved = await api({
  action: 'save_skill',
  skill: {
    name: `Synthetic smoke revision ${Date.now()}`,
    author: 'automated-smoke (synthetic only)',
    parentId: state.skills[0].id,
    rationale:
      'Verify persistence and policy plumbing; not a research finding.',
    sourceRunIds: [baseline.manifest.runId],
    instructions: {
      ...state.skills[0].instructions,
      D2T: 'Use specific negotiable questions and distinct issue boundaries.',
    },
  },
});
const comparison = await api({
  action: 'run',
  engine: 'mock',
  caseId: 'synthetic-water-dev',
  skillId: saved.skill.id,
  baselineRunId: baseline.manifest.runId,
});
assert.equal(
  comparison.manifest.referenceVersion,
  baseline.manifest.referenceVersion,
);
assert.equal(
  comparison.manifest.preferenceMemoryVersion,
  baseline.manifest.preferenceMemoryVersion,
);
assert.equal(comparison.manifest.assistantSkillVersion, saved.skill.id);
const targets = await api({
  action: 'targets',
  engine: 'mock',
  caseId: 'synthetic-water-train',
  stage: 'T2A',
});
assert.ok(targets.topics.length > 1);
const target = targets.topics[1];
const task = await api({
  action: 'next',
  engine: 'mock',
  caseId: 'synthetic-water-train',
  stage: 'T2A',
  topicId: target.id,
});
assert.equal(task.task.context.topic.id, target.id);
const reopened = await api({
  action: 'read_run',
  runId: comparison.manifest.runId,
});
assert.equal(reopened.manifest.baselineRunId, baseline.manifest.runId);
console.log(
  JSON.stringify(
    {
      status: 'passed',
      calibrationPairs: calibration.comparisons.length,
      savedSkill: saved.skill.id,
      baselineRunId: baseline.manifest.runId,
      comparisonRunId: comparison.manifest.runId,
      referencePinned: true,
      targetSelection: target.id,
    },
    null,
    2,
  ),
);
