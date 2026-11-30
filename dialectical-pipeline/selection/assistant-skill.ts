import {
  contentHash,
  exactKeys,
  object,
  strings,
  text,
} from '../../lib/negotiation-graph';

export const SKILL_STAGES = ['D2T', 'T2A', 'A2E'] as const;
export type SkillStage = (typeof SKILL_STAGES)[number];
export type SkillInstructions = Record<SkillStage, string>;
export type AssistantSkill = {
  id: string;
  name: string;
  parentId: string | null;
  instructions: SkillInstructions;
  rationale: string;
  author: string;
  sourceRunIds: string[];
  createdAt: string;
};

export async function createAssistantSkill(
  value: unknown,
  createdAt: string,
): Promise<AssistantSkill> {
  const v = object(value, 'Skill');
  exactKeys(
    v,
    ['name', 'parentId', 'instructions', 'rationale', 'author', 'sourceRunIds'],
    'Skill',
  );
  const rules = object(v.instructions, 'Skill instructions');
  exactKeys(rules, SKILL_STAGES, 'Skill instructions');
  const instructions = {} as SkillInstructions;
  for (const stage of SKILL_STAGES) {
    instructions[stage] = text(rules[stage], `${stage} instructions`).trim();
    if (instructions[stage].length > 6000)
      throw new Error('Each stage is limited to 6,000 characters.');
  }
  const payload = {
    name: text(v.name, 'Skill name').trim(),
    parentId: v.parentId === null ? null : text(v.parentId, 'Parent Skill'),
    instructions,
    rationale: text(v.rationale, 'Change rationale').trim(),
    author: text(v.author, 'Author').trim(),
    sourceRunIds: [
      ...new Set(strings(v.sourceRunIds, 'Source run IDs')),
    ].sort(),
    createdAt: text(createdAt, 'Created at'),
  };
  if (
    payload.name.length > 120 ||
    payload.rationale.length > 2000 ||
    payload.author.length > 120 ||
    payload.sourceRunIds.length > 50
  )
    throw new Error('Skill metadata is too large.');
  return { id: `skill-${await contentHash(payload)}`, ...payload };
}

export async function verifyAssistantSkill(skill: AssistantSkill) {
  const { id, createdAt, ...payload } = skill;
  const clean = await createAssistantSkill(payload, createdAt);
  if (clean.id !== id) throw new Error('Skill integrity check failed.');
  return clean;
}

export function defaultAssistantSkill() {
  return createAssistantSkill(
    {
      name: 'Structural preparation baseline',
      parentId: null,
      author: 'Accord Desk',
      rationale:
        'Initial explicit three-stage policy; no automatic optimization.',
      sourceRunIds: [],
      instructions: {
        D2T: 'Identify specific negotiable issues from available documents and the owner context. Use distinct, descriptive titles and avoid duplicate topics.',
        T2A: 'For each issue prepare concise argument outlines, explicit premises, assumptions and qualifiers. Keep the issue-to-argument links accurate.',
        A2E: 'Attach exact source passages. Distinguish supports, refutes, qualifies and context. Expose missing support rather than inventing evidence.',
      },
    },
    '2026-01-01T00:00:00.000Z',
  );
}

export function skillPrompt(skill: AssistantSkill) {
  return SKILL_STAGES.map(
    (stage) => `${stage} POLICY:\n${skill.instructions[stage]}`,
  ).join('\n\n');
}

export async function createReflectedAssistantSkill(input: {
  parent: AssistantSkill;
  stage: SkillStage;
  reflection: unknown;
  sourceRunIds: string[];
  timestamp: string;
}): Promise<AssistantSkill | null> {
  const { stage, timestamp, sourceRunIds } = input;
  const parent = await verifyAssistantSkill(input.parent);
  if (!SKILL_STAGES.includes(stage)) throw new Error('Unknown Skill stage.');
  const reflection = object(input.reflection, 'Skill reflection');
  exactKeys(reflection, ['instruction', 'rationale'], 'Skill reflection');
  const instruction = text(
    reflection.instruction,
    'Reflected instruction',
  ).trim();
  if (instruction === parent.instructions[stage]) return null;
  return createAssistantSkill(
    {
      name: `Reflected ${stage} policy`,
      parentId: parent.id,
      instructions: { ...parent.instructions, [stage]: instruction },
      rationale: text(reflection.rationale, 'Reflection rationale').trim(),
      author: 'Skill reflection',
      sourceRunIds,
    },
    timestamp,
  );
}
