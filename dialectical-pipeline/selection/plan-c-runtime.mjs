import { selectSubgraphs } from './subgraph-selector.mjs';

class SelectionRuntimeError extends Error {
  constructor(status, reason) {
    super(reason);
    this.status = status;
  }
}

export function selectionGeneration(policies = {}) {
  const generation = policies.generation ?? {};
  return {
    ...generation,
    maxTokens: generation.maxTokens ?? policies.maxTokens ?? 1000,
    temperature: generation.temperature ?? 0,
  };
}

export function selectionModelAdapter({
  generate,
  model,
  generation: defaults,
}) {
  return {
    identifier: model,
    async complete(request) {
      const { maxTokens, temperature, maxInputCharacters } = {
        ...defaults,
        ...request.generation,
      };
      const user = JSON.stringify(request.input);
      if (
        maxInputCharacters !== undefined &&
        (!Number.isSafeInteger(maxInputCharacters) ||
          maxInputCharacters < 1 ||
          user.length > maxInputCharacters)
      ) {
        throw new SelectionRuntimeError(
          'invalid_skill_input',
          'selection_model_input_budget',
        );
      }
      let result;
      try {
        result = await generate({
          model,
          system: request.system,
          user,
          maxTokens: maxTokens ?? defaults?.maxTokens ?? 1000,
          temperature: temperature ?? defaults?.temperature ?? 0,
          ...(maxInputCharacters !== undefined ? { maxInputCharacters } : {}),
        });
      } catch {
        throw new SelectionRuntimeError(
          'skill_adapter_error',
          'selection_model_request_failed',
        );
      }
      try {
        if (typeof result?.text !== 'string') throw new TypeError();
        return JSON.parse(result.text);
      } catch {
        throw new SelectionRuntimeError(
          'invalid_skill_output',
          'selection_model_invalid_json',
        );
      }
    },
  };
}

export function alignSelectionTopics(topicIdByAlias, selectionTopics) {
  const index = selectionTopics?.byTopic;
  if (
    selectionTopics?.deidentificationReviewed !== true ||
    !index ||
    typeof index !== 'object' ||
    Array.isArray(index)
  ) {
    throw new SelectionRuntimeError(
      'invalid_skill_input',
      'selection_topics_not_reviewed',
    );
  }
  return Object.fromEntries(
    Object.entries(topicIdByAlias)
      .filter(([, id]) => Object.hasOwn(index, id))
      .map(([alias, id]) => [alias, index[id]]),
  );
}

function failureFor(error) {
  if (error instanceof SelectionRuntimeError)
    return { status: error.status, reason: error.message };
  const message = error instanceof Error ? error.message : '';
  if (message.includes('vetted, de-identified'))
    return {
      status: 'invalid_skill_input',
      reason: 'missing_vetted_topic_summary',
    };
  let reason = 'invalid_selection_response';
  if (message.includes('explicit STOP')) reason = 'missing_or_invalid_stop';
  else if (message.includes('unavailable, repeated, or invalid action'))
    reason = 'unavailable_or_repeated_action';
  else if (message.includes('exceeded a hard budget'))
    reason = 'hard_budget_exceeded';
  return { status: 'invalid_skill_output', reason };
}

export async function createPlanCSelector({
  policies,
  skill,
  generate,
  model,
}) {
  const { selectSubgraphsWithSelectionSkill } =
    await import('./skill-evolution.ts');
  const generation = selectionGeneration(policies);
  const skillModel = selectionModelAdapter({ generate, model, generation });
  return {
    ...policies,
    plan: 'C',
    async select(view, { topicIdByAlias, selectionTopics }) {
      try {
        const topicSummaries = alignSelectionTopics(
          topicIdByAlias,
          selectionTopics,
        );
        const result = await selectSubgraphsWithSelectionSkill(view, {
          skill,
          model: skillModel,
          generation,
          coefficients: policies.coefficients,
          topicSummaries,
        });
        return { ...result, selectionStatus: 'completed', effectivePlan: 'C' };
      } catch (error) {
        const { status, reason } = failureFor(error);
        if (policies.fallbackToPlanB === true) {
          return {
            ...selectSubgraphs(view, { ...policies, plan: 'B' }),
            selectionStatus: 'fallback_plan_b',
            effectivePlan: 'B',
            selectionFailureReason: reason,
            fallbackReason: reason,
          };
        }
        return {
          snapshotId: view.snapshotId,
          familyId: view.familyId,
          asOfTurn: view.asOfTurn,
          plan: 'C',
          selectionStatus: status,
          effectivePlan: null,
          selectionFailureReason: reason,
          bundleIds: [],
          trace: [{ action: 'STOP', reason: status }],
          stopReason: status,
        };
      }
    },
  };
}
