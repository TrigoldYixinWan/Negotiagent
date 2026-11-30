/**
 * Reproducible prompt profiles and budget configurations for the General Chatbot
 * Control-Group Experiment.
 *
 * All profiles use `runNegotiationChatbot` from
 * `dialectical-pipeline/evaluation/negotiation-chatbot-baselines.mjs` against the
 * exact same sealed BEFORE documents and participant goal as `dialectical_assist`.
 */

export const CHATBOT_CONTROL_PROFILE_ORDER = [
  'long_context_default',
  'long_context_matched4',
  'hybrid_rag_matched4',
];

export const CHATBOT_CONTROL_PROFILES = {
  long_context_default: {
    id: 'long_context_default',
    label: 'Chatbot Long-Context (Unconstrained Count, <=3500B)',
    mode: 'chatbot_long_context',
    maxInput: 30_000,
    maxOutputTokens: 2048,
    maxDisplayBytes: 3500,
    maxSources: 12,
    timeoutMs: 120_000,
    guidance: [
      'Goal alignment: Prepare the participant for this negotiation using the exact same objective as the dialectical preparation brief.',
      'Identify core party disagreements, decisive conditions or exceptions, and concrete actionable verification checks before the meeting.',
      'For every point, cite 1 to 2 exact verbatim quotes copied character-for-character from the matching sourceId so each factual claim and condition can be verified directly against the supplied record.',
      'Keep points concise and non-redundant within the 3500-byte display brief budget.',
    ].join(' '),
  },
  long_context_matched4: {
    id: 'long_context_matched4',
    label: 'Chatbot Long-Context (Matched 4-Point Budget, <=3500B)',
    mode: 'chatbot_long_context',
    maxInput: 30_000,
    maxOutputTokens: 2048,
    maxDisplayBytes: 3500,
    maxSources: 12,
    timeoutMs: 120_000,
    guidance: [
      'Goal alignment: Prepare the participant for this negotiation under the exact same card budget as the dialectical preparation brief.',
      'Produce at most 4 concise, high-priority points totaling at most 3500 UTF-8 bytes.',
      'Each point should target a distinct core disagreement, critical condition, or concrete verification move backed by 1 to 2 exact verbatim quotes copied character-for-character from the matching sourceId.',
    ].join(' '),
  },
  hybrid_rag_matched4: {
    id: 'hybrid_rag_matched4',
    label: 'Chatbot Hybrid RAG (Top-12 Passages, Matched 4-Point Budget, <=3500B)',
    mode: 'chatbot_hybrid_rag',
    allowSparse: true,
    maxInput: 30_000,
    maxOutputTokens: 2048,
    maxDisplayBytes: 3500,
    maxSources: 12,
    timeoutMs: 120_000,
    guidance: [
      'Goal alignment: Prepare the participant for this negotiation using only the retrieved top-12 passages under the exact same card budget as the dialectical preparation brief.',
      'Produce at most 4 concise, high-priority points totaling at most 3500 UTF-8 bytes.',
      'Each point should target a distinct core disagreement, critical condition, or concrete verification move backed by 1 to 2 exact verbatim quotes copied character-for-character from the matching sourceId.',
    ].join(' '),
  },
};

export function resolveChatbotControlProfiles(requestedIds) {
  const ids = requestedIds?.length
    ? requestedIds
    : CHATBOT_CONTROL_PROFILE_ORDER;
  return ids.map((id) => {
    const profile = CHATBOT_CONTROL_PROFILES[id];
    if (!profile) {
      throw new Error(
        `Unknown chatbot control profile "${id}". Valid profiles: ${CHATBOT_CONTROL_PROFILE_ORDER.join(', ')}.`,
      );
    }
    return profile;
  });
}
