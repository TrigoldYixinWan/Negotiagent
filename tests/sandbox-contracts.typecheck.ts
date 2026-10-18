import type { AssistantGraph, CaseSnapshot } from '../lib/negotiation-graph';
import type { ReferenceBuilder } from '../lib/sandbox/reference';

function referenceBuilderRejectsAssistant(
  builder: ReferenceBuilder,
  snapshot: CaseSnapshot,
  assistantGraph: AssistantGraph,
) {
  void builder.build(
    {
      snapshot,
      demonstrations: [],
      preferenceMemoryVersion: 'v1',
      // @ts-expect-error Assistant output is not a legal ReferenceBuilder input.
      assistantGraph,
    },
    '2026-01-01T00:00:00.000Z',
  );
}
void referenceBuilderRejectsAssistant;
