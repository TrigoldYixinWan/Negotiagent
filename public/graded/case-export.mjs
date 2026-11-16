// CaseSnapshot consumers slice DocumentChunk text using JavaScript UTF-16 offsets.
export async function exportCase(
  visibility,
  manifest,
  revision,
  agenda,
  index,
  scope,
) {
  if (!agenda.length)
    throw new Error('Select a scope with cited agenda outlines.');
  const topics = [],
    args = [],
    evidence = [],
    sourceSpans = [],
    chunks = new Map(),
    documents = [];
  for (const topic of agenda) {
    const docIds = new Set();
    for (const item of topic.outlines) {
      const aid = 'argument:' + item.id;
      const evidenceIds = [];
      for (const [i, span] of item.evidence.entries()) {
        const row = index.sentenceById.get(span.sentence_id);
        const chars = Array.from(row.text);
        if (chars.slice(span.start, span.end).join('') !== span.quote)
          throw new Error('Unverified case evidence.');
        docIds.add(row.doc_id);
        chunks.set(row.id, {
          id: row.id,
          documentId: row.doc_id,
          position: 0,
          text: row.text,
        });
        const eid = aid + ':span:' + i;
        evidenceIds.push(eid);
        sourceSpans.push({ evidenceId: eid, ...span });
        evidence.push({
          id: eid,
          documentId: row.doc_id,
          chunkId: row.id,
          quote: span.quote,
          start: chars.slice(0, span.start).join('').length,
          end: chars.slice(0, span.end).join('').length,
          targetArgumentId: aid,
          relation: 'context',
          explanation: 'Original source for the attributed proposition.',
        });
      }
      for (const condition of item.conditions) {
        const source = index.sentenceById.get(condition.sentence_id);
        if (!source?.text.includes(condition.quote))
          throw new Error('Condition quotation could not be verified.');
        docIds.add(source.doc_id);
        chunks.set(source.id, {
          id: source.id,
          documentId: source.doc_id,
          position: 0,
          text: source.text,
        });
      }
      args.push({
        id: aid,
        topicIds: [topic.id],
        outline: item.text,
        claim: item.text,
        premises: [],
        assumptions: [],
        qualifiers: [
          item.speaker,
          item.modality,
          item.polarity && 'Polarity: ' + item.polarity,
          ...item.conditions.map(
            (c) => 'Condition (' + c.sentence_id + '): ' + c.quote,
          ),
        ].filter(Boolean),
        stance: 'neutral',
        relation: 'claim',
        opponentScenarioIds: [],
        evidenceIds,
      });
    }
    topics.push({
      id: topic.id,
      label: topic.label,
      description: 'Selected release concept',
      documentIds: [...docIds],
    });
  }
  for (const doc of new Set([...chunks.values()].map((c) => c.documentId))) {
    const rows = [...chunks.values()]
      .filter((c) => c.documentId === doc)
      .sort((a, b) => a.id.localeCompare(b.id));
    rows.forEach((row, i) => {
      row.position = i;
    });
    const bytes = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(JSON.stringify(rows.map((c) => [c.id, c.text]))),
    );
    documents.push({
      id: doc,
      name: index.nodeById.get(doc).filename,
      visibility,
      availableAtTurn: 0,
      contentHash: Array.from(new Uint8Array(bytes), (b) =>
        b.toString(16).padStart(2, '0'),
      ).join(''),
    });
  }
  const caseId = [
    manifest.release_id,
    scope.doc || 'all',
    scope.concept || 'all',
  ].join('/');
  const snapshot = {
    caseId,
    scenarioId: manifest.graph_id,
    sessionId: manifest.graph_id,
    version: revision,
    asOfTurn: 0,
    documents,
    chunks: [...chunks.values()],
    dialoguePrefix: [],
  };
  return {
    format: 'accord-graded-case-1',
    scope,
    revision,
    sourceSpans,
    snapshot,
    assistantGraph: {
      kind: 'assistant',
      caseId,
      model: 'deterministic-graph-projection',
      skillVersion: 'graded-agenda-1',
      graph: {
        documents,
        topics,
        arguments: args,
        evidence,
        opponentScenarios: [],
        argumentRelations: [],
      },
    },
  };
}
