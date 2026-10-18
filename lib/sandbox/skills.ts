import {
  verifyAssistantSkill,
  defaultAssistantSkill,
  type AssistantSkill,
} from '../assistant-skill';
import type { ResearchStore } from './store';

// Human-authored revisions are explicit artifacts. No reference or report is put in the policy automatically.
export async function validateSkillRevision(
  store: ResearchStore,
  skill: AssistantSkill,
) {
  await verifyAssistantSkill(skill);
  if (skill.parentId) {
    if (!(await store.getSkill(skill.parentId)))
      throw new Error('Parent Skill not found.');
  } else if (skill.id !== (await defaultAssistantSkill()).id) {
    throw new Error('New Skills must be revisions of an existing version.');
  }
  for (const id of skill.sourceRunIds) {
    const run = await store.getRun(id, 'development');
    if (!run || run.manifest.mode !== 'development')
      throw new Error('Skill revisions may cite development runs only.');
  }
}
