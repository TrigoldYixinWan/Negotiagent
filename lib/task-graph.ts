import {
  object,
  parseMappingGraph,
  parseSnapshot,
  type AssistantGraph,
  type CaseSnapshot,
} from './negotiation-graph';
import type { ModelAdapter } from './sandbox/model';
import {
  defaultAssistantSkill,
  skillPrompt,
  verifyAssistantSkill,
  type AssistantSkill,
} from './assistant-skill';
import { TASK_ASSISTANT_PROMPT } from './sandbox/prompts';
import type { ExperimentConfig } from './sandbox/types';

// A task capability receives only an observable snapshot and model transport, never research storage.
export async function generateAssistantGraph(
  snapshot: CaseSnapshot,
  model: ModelAdapter,
  config: ExperimentConfig,
  skill?: AssistantSkill,
): Promise<AssistantGraph> {
  const current = parseSnapshot(snapshot);
  const policy = await verifyAssistantSkill(
    skill ?? (await defaultAssistantSkill()),
  );
  const response = object(
    await model.complete({
      operation: 'task_assistant',
      promptVersion: policy.id,
      system: `${TASK_ASSISTANT_PROMPT}\n\n${skillPrompt(policy)}`,
      input: { snapshot: current },
      generation: config.generation,
    }),
  );
  return {
    kind: 'assistant',
    caseId: current.caseId,
    skillVersion: policy.id,
    model: model.identifier,
    graph: parseMappingGraph(response.graph),
  };
}
