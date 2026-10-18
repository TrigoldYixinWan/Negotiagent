import {
  FAILURE_CATEGORIES,
  type InternalEvaluationReport,
  type OptimizerFeedback,
  type RecommendationTag,
} from './types';

// This is the ONLY supported internal -> optimizer conversion. No identifiers, strings from models,
// source metadata, examples, manifests or arbitrary diagnostic fields cross this boundary.
export function toOptimizerFeedback(
  report: InternalEvaluationReport,
): OptimizerFeedback {
  const safeScore = (n: number) =>
    Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
  const failureFrequencies: OptimizerFeedback['failureFrequencies'] = {};
  for (const category of FAILURE_CATEGORIES) {
    const count = report.failures.filter((f) => f.category === category).length;
    if (count) failureFrequencies[category] = count;
  }
  const recommendations: RecommendationTag[] = [];
  if (failureFrequencies.missing_topic || failureFrequencies.irrelevant_topic)
    recommendations.push('review_topic_coverage');
  if (
    failureFrequencies.missing_argument ||
    failureFrequencies.wrong_argument ||
    failureFrequencies.wrong_topic ||
    failureFrequencies.wrong_stance ||
    failureFrequencies.wrong_relation
  )
    recommendations.push('review_argument_structure');
  if (
    failureFrequencies.missing_source ||
    failureFrequencies.invalid_quote ||
    failureFrequencies.unsupported_evidence ||
    failureFrequencies.unrelated_evidence ||
    failureFrequencies.missing_required_evidence
  )
    recommendations.push('verify_source_grounding');
  if (
    failureFrequencies.duplicate_topic ||
    failureFrequencies.duplicate_argument
  )
    recommendations.push('deduplicate_mappings');
  return {
    schemaVersion: 'optimizer-feedback-v1',
    scores: {
      overall: safeScore(report.scores.overall),
      D2T: safeScore(report.scores.S_D2T),
      T2A: safeScore(report.scores.S_T2A),
      A2E: safeScore(report.scores.S_A2E),
    },
    failureFrequencies,
    recommendations,
  };
}
