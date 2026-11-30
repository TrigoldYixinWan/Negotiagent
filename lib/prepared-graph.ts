import type { PreparationDocument } from './bulk-context';
import type { NegotiationBrief, PreparedModules } from './live-session';
import {
  contentHash,
  type AgendaItem,
  type AssistantGraph,
  type CaseSnapshot,
  type MappingGraph,
} from './negotiation-graph';

export {
  buildDecisionCard,
  buildDecisionBrief,
  decisionCardText,
  renderDecisionBrief,
} from './decision-cards.mjs';

export const PREPARED_GRAPH_ADAPTER_VERSION = 'prepared-brief-graph-v1';

// Adapter for the existing batched preparation pipeline. It does not claim that a retrieved
// passage entails a recommended move: automatically attached evidence is explicitly context.
export async function adaptPreparedNegotiation(input: {
  caseId: string;
  sessionId: string;
  brief: NegotiationBrief;
  documents: PreparationDocument[];
  model: string | null;
}) {
  const documents = await Promise.all(
    input.documents.map(async (d) => ({
      id: d.id,
      name: d.name,
      visibility: d.visibility,
      availableAtTurn: 0,
      contentHash: await contentHash(d.extractedText),
    })),
  );
  const chunks = input.documents.flatMap((d) => {
    const parts = [];
    for (let offset = 0; offset < d.extractedText.length; offset += 3000)
      parts.push({
        id: `${d.id}:raw:${offset}`,
        documentId: d.id,
        position: offset / 3000,
        text: d.extractedText.slice(offset, offset + 3000),
      });
    return parts;
  });
  const snapshot: CaseSnapshot = {
    caseId: input.caseId,
    scenarioId: input.sessionId,
    sessionId: input.sessionId,
    version: PREPARED_GRAPH_ADAPTER_VERSION,
    asOfTurn: 0,
    documents,
    chunks,
    dialoguePrefix: [],
  };
  const graph: MappingGraph = {
    documents,
    topics: [],
    arguments: [],
    evidence: [],
    opponentScenarios: [],
    argumentRelations: [],
  };
  input.brief.issuePlan.forEach((issue, index) => {
    const topicId = `issue-${index + 1}`,
      argumentId = `argument-${index + 1}`;
    const terms = issue.issue.toLowerCase().match(/[a-z]{4,}/g) || [];
    const relevant = chunks
      .map((chunk) => ({
        chunk,
        score: terms.filter((term) => chunk.text.toLowerCase().includes(term))
          .length,
      }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.chunk.id.localeCompare(b.chunk.id))
      .slice(0, 2);
    const documentIds = [
      ...new Set(relevant.map((entry) => entry.chunk.documentId)),
    ];
    graph.topics.push({
      id: topicId,
      label: issue.issue,
      description: issue.publicBasis,
      documentIds,
    });
    const evidenceIds = relevant.map(({ chunk }, i) => {
      const id = `evidence-${index + 1}-${i + 1}`;
      graph.evidence.push({
        id,
        documentId: chunk.documentId,
        chunkId: chunk.id,
        quote: chunk.text,
        start: 0,
        end: chunk.text.length,
        targetArgumentId: argumentId,
        relation: 'context',
        explanation:
          'Topic-related source context selected by the prepared-brief adapter; entailment has not been asserted.',
      });
      return id;
    });
    const privateOutline = Boolean(issue.ownerGoal.trim());
    graph.arguments.push({
      id: argumentId,
      topicIds: [topicId],
      outline: `${privateOutline ? 'Internal — ' : ''}${issue.nextAction}`,
      claim: issue.nextAction,
      premises: [issue.publicBasis, issue.ownerGoal].filter(Boolean),
      assumptions: [],
      qualifiers: [issue.disclosure].filter(Boolean),
      stance: 'support',
      relation: 'claim',
      opponentScenarioIds: [],
      evidenceIds,
    });
  });
  const assistantGraph: AssistantGraph = {
    kind: 'assistant',
    caseId: input.caseId,
    skillVersion: PREPARED_GRAPH_ADAPTER_VERSION,
    model: input.model || 'prepared-brief-adapter',
    graph,
  };
  return { snapshot, assistantGraph };
}

export function legacyAgenda(
  brief: Partial<NegotiationBrief> | null | undefined,
  modules: Partial<PreparedModules> | null | undefined,
): AgendaItem[] {
  // Pending/failed runs persist {}, and older briefs predate issuePlan.
  // Check the stored arrays before projecting either format into the UI.
  if (Array.isArray(brief?.issuePlan) && brief.issuePlan.length)
    return brief.issuePlan.map((issue, index) => ({
      id: `legacy-issue-${index}`,
      topic: issue.issue,
      arguments: [
        {
          id: `legacy-argument-${index}`,
          outline: `${issue.ownerGoal ? 'Internal — ' : ''}${issue.nextAction}`,
        },
      ],
    }));
  const agenda = Array.isArray(modules?.agenda) ? modules.agenda : [];
  return agenda.map((item) => ({
    id: item.id,
    topic: item.label,
    arguments: item.sentences.map((outline, index) => ({
      id: `${item.id}-${index}`,
      outline,
    })),
  }));
}
