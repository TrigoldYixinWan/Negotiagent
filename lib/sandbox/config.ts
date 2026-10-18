import type { ExperimentConfig } from './types';

// Demonstration settings, not empirically calibrated research weights or acceptance criteria.
export const DEMO_CONFIG: ExperimentConfig = {
  version: 'sandbox-demo-config-v1',
  matching: {
    topicThreshold: 0.3,
    argumentThreshold: 0.35,
    argumentSemanticFloor: 0.2,
    evidenceThreshold: 0.4,
    argumentWeights: {
      semantic: 0.4,
      topic: 0.3,
      stance: 0.15,
      relation: 0.15,
    },
  },
  stageWeights: { D2T: 1, T2A: 1, A2E: 1 },
  evidenceConfidenceThreshold: 0.5,
  criticAgreementThreshold: null,
  retrievalLimitPerStage: 3,
  generation: { temperature: 0, maxTokens: 6000, maxInputCharacters: 180000 },
  reasonTags: [
    'better_coverage',
    'more_specific',
    'more_actionable',
    'better_argument',
    'better_grounded',
    'wrong_topic',
    'wrong_argument',
    'unsupported',
    'redundant',
    'too_broad',
    'too_narrow',
  ],
  mockSynonyms: {
    shipment: 'delivery',
    shipping: 'delivery',
    deliveries: 'delivery',
    cost: 'price',
    pricing: 'price',
    charges: 'price',
    schedule: 'timing',
    timetable: 'timing',
    fee: 'price',
    goods: 'supplies',
  },
};

export function validateConfig(config: ExperimentConfig) {
  const bounded = [
    config.matching.topicThreshold,
    config.matching.argumentThreshold,
    config.matching.argumentSemanticFloor,
    config.matching.evidenceThreshold,
    config.evidenceConfidenceThreshold,
    ...(config.criticAgreementThreshold === null
      ? []
      : [config.criticAgreementThreshold]),
  ];
  if (
    !config.version ||
    bounded.some((n) => !Number.isFinite(n) || n < 0 || n > 1)
  )
    throw new Error('Invalid experiment thresholds.');
  for (const weights of [
    config.stageWeights,
    config.matching.argumentWeights,
  ]) {
    if (
      Object.values(weights).some((n) => !Number.isFinite(n) || n < 0) ||
      Object.values(weights).reduce((a, b) => a + b, 0) <= 0
    )
      throw new Error(
        'Experiment weights must be nonnegative with a positive sum.',
      );
  }
  if (
    !Number.isInteger(config.retrievalLimitPerStage) ||
    config.retrievalLimitPerStage < 0 ||
    config.retrievalLimitPerStage > 20
  )
    throw new Error('Invalid memory retrieval limit.');
  if (
    !Number.isFinite(config.generation.temperature) ||
    config.generation.temperature < 0 ||
    config.generation.temperature > 2 ||
    !Number.isInteger(config.generation.maxTokens) ||
    config.generation.maxTokens < 1 ||
    !Number.isInteger(config.generation.maxInputCharacters) ||
    config.generation.maxInputCharacters < 1
  )
    throw new Error('Invalid model generation settings.');
  return config;
}
