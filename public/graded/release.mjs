import {
  applySourceEdit,
  buildIndexes,
  codePointSlice,
  semanticArrow,
  validatedEffect,
} from './adapter.mjs';
import { exportCase } from './case-export.mjs';

export async function readManifest(reader) {
  const manifest = JSON.parse(await reader.text('manifest.json'));
  if (
    manifest.bundle_schema_version !== 'semgraph-ui-bundle-1' ||
    manifest.source_schema_version !== 'graded-1' ||
    manifest.offset_unit !== 'unicode_code_point' ||
    manifest.offset_interval !== '[start,end)' ||
    ![manifest.graph_id, manifest.release_id, manifest.created_at].every(
      (value) => typeof value === 'string' && value.length,
    )
  ) {
    throw new Error('Select an extracted graded negotiation graph bundle.');
  }
  return manifest;
}

const collections = [
  'hierarchy_nodes',
  'sentences',
  'concepts',
  'functions',
  'pair_reviews',
  'semantic_edges',
  'queries',
  'counterfactual_index',
];
const lookup = (map, id) => {
  const value = map.get(id);
  if (!value) throw new Error('Record unavailable in this release.');
  return value;
};
const topicLinks = new Set(['topic_association', 'contextual_link']);
const brief = (row) => ({
  id: row.id,
  doc: row.doc_id,
  paragraph: row.parent_id,
  text: row.text,
});
const page = (rows, offset) => {
  const start = Math.max(0, Number.parseInt(offset, 10) || 0);
  return {
    rows: rows.slice(start, start + 20),
    total: rows.length,
    offset: start,
  };
};
async function digest(text) {
  const hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

export async function openRelease(reader) {
  const manifest = await readManifest(reader);
  const graph = {};
  const digests = [];
  async function readSplit(path) {
    const raw = await reader.text(path);
    digests.push([path, await digest(raw)]);
    return raw;
  }
  for (const key of collections) {
    const raw = await readSplit('data/' + key + '.jsonl');
    const records = raw
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    const expected =
      key === 'counterfactual_index'
        ? manifest.counterfactual_count
        : manifest.counts[key];
    if (records.length !== expected)
      throw new Error('Incomplete release collection: ' + key);
    graph[key] = records;
  }
  const indexes = JSON.parse(await readSplit('data/indexes.json'));
  const { coverage } = JSON.parse(await readSplit('data/metadata.json'));
  const { items: followups } = JSON.parse(
    await readSplit('provenance/quality_followups.json'),
  );
  const index = buildIndexes({
    ...graph,
    counterfactuals: graph.counterfactual_index,
  });
  const concepts = new Map(graph.concepts.map((c) => [c.concept_id, c]));
  const documents = graph.hierarchy_nodes.filter((n) => n.type === 'document');
  const fingerprint = await digest(JSON.stringify(digests));
  const revision = JSON.stringify([
    manifest.graph_id,
    manifest.release_id,
    manifest.created_at,
    fingerprint,
  ]);
  const visibility =
    manifest.graph_id === 'shared-negotiation-v3' &&
    manifest.release_id === 'shared_graded_release_v3' &&
    fingerprint ===
      '9b572511797d69bd9a4ec754f8f3b971a709d18811dd3fa32c918399bdb7385c'
      ? 'public'
      : 'only_me';
  function evidence(span) {
    const source = lookup(index.sentenceById, span.sentence_id);
    if (
      !Number.isInteger(span.start) ||
      !Number.isInteger(span.end) ||
      span.start < 0 ||
      span.start >= span.end ||
      span.end > Array.from(source.text).length ||
      codePointSlice(source.text, span.start, span.end) !== span.quote
    )
      throw new Error('Source quotation could not be verified.');
    return span;
  }
  function source(id) {
    const row = lookup(index.sentenceById, id);
    const parent = lookup(index.nodeById, row.parent_id);
    if (codePointSlice(parent.text, row.start, row.end) !== row.text)
      throw new Error('Source location does not match the paragraph.');
    for (const proposition of row.propositions)
      proposition.evidence.forEach(evidence);
    const acts = [
      ...new Set([
        ...(index.functionsBySource.get(id) || []),
        ...(index.functionsByTarget.get(id) || []),
        ...(index.functionsByScope.get(id) || []),
      ]),
    ];
    return {
      row,
      parent,
      document: lookup(index.nodeById, row.doc_id),
      acts,
      concepts: (indexes.concept_ids_by_sentence[id] || []).map((key) =>
        lookup(concepts, key),
      ),
    };
  }
  function pair(id) {
    const review = lookup(index.relationByPair, id);
    const edges = (index.semanticEdgesByPair.get(id) || []).map((edge) => {
      edge.evidence.forEach(evidence);
      return { ...edge, arrow: semanticArrow(edge) };
    });
    return {
      review,
      query: lookup(index.queryByPair, id),
      edges,
      comparison: index.cfByPair.get(id) ?? null,
    };
  }
  function neighbors(id, filter, tier, offset) {
    lookup(index.sentenceById, id);
    // The reviewed pair index includes explicit none and unresolved assessments.
    const ids = indexes.query_ids_by_sentence[id] || [];
    const rows = [];
    for (const qid of ids) {
      const pid = qid.replace(/^q_/, '');
      const review = lookup(index.relationByPair, pid);
      if (tier && review.tier !== tier) continue;
      for (const edge of index.semanticEdgesByPair.get(pid) || []) {
        if (
          filter === 'assessment' ||
          (filter === 'context' && !topicLinks.has(edge.relation_type)) ||
          (filter === 'claims' && topicLinks.has(edge.relation_type))
        )
          continue;
        rows.push({
          id: edge.edge_id,
          pairId: pid,
          type: edge.relation_type,
          arrow: semanticArrow(edge),
          other: edge.source === id ? edge.target : edge.source,
          primary: edge.primary,
          status: edge.resolution_status,
          tier: edge.tier,
        });
      }
      if (filter === 'assessment')
        rows.push({
          id: pid,
          pairId: pid,
          type: review.relation_type,
          arrow: semanticArrow(review),
          other: review.source === id ? review.target : review.source,
          primary: true,
          status: review.resolution_status,
          tier: review.tier,
        });
    }
    return page(rows, offset);
  }
  function agenda(doc, concept) {
    const topics = [];
    const used = new Set();
    const headings = concept
      ? [lookup(concepts, concept)]
      : graph.concepts.filter((c) => c.resolution !== 'unresolved_exact_only');
    for (const heading of headings) {
      const units = (indexes.sentence_ids_by_concept[heading.concept_id] || [])
        .map((id) => lookup(index.sentenceById, id))
        .filter((s) => (!doc || s.doc_id === doc) && !used.has(s.id));
      const hasAct = (s) =>
        (index.functionsBySource.get(s.id) || []).some(
          (a) => a.status === 'resolved' && a.speaker_resolution === 'resolved',
        );
      units.sort((a, b) => Number(hasAct(b)) - Number(hasAct(a)));
      const outlines = [];
      for (const s of units) {
        const p = s.propositions.find((p) =>
          p.evidence.some((e) => e.sentence_id === s.id),
        );
        if (!p) continue;
        outlines.push({
          id: s.id,
          text: p.text,
          speaker: p.speaker,
          modality: p.modality,
          polarity: p.polarity,
          conditions: p.conditions || [],
          evidence: p.evidence.map((verify) => evidence(verify)),
        });
        used.add(s.id);
        if (outlines.length === 2) break;
      }
      if (outlines.length)
        topics.push({ id: heading.concept_id, label: heading.label, outlines });
      if (topics.length === 5) break;
    }
    return topics;
  }
  async function comparison(id) {
    const summary = lookup(index.cfById, id);
    const {
      path,
      byte_offset: start,
      byte_length: length,
    } = summary.record_location;
    if (
      !/^data\/counterfactuals\/(paragraph|document|corpus)\.jsonl$/.test(
        path,
      ) ||
      !Number.isSafeInteger(start) ||
      start < 0 ||
      !Number.isSafeInteger(length) ||
      length <= 0 ||
      length > 4_000_000
    )
      throw new Error('Invalid comparison locator.');
    const record = JSON.parse(await reader.range(path, start, length));
    if (
      record.cf_id !== id ||
      record.pair_id !== summary.pair_id ||
      record.status !== summary.status
    )
      throw new Error('Comparison locator does not match the release.');
    const originals = new Map(
      (record.original_sentences || []).map((s) => [s.sentence_id, s.text]),
    );
    const edited = new Map(
      (record.current_sentences || []).map((s) => [s.sentence_id, s.text]),
    );
    for (const [sid, text] of originals)
      if (lookup(index.sentenceById, sid).text !== text)
        throw new Error(
          'Original comparison evidence differs from the source.',
        );
    // Invalid proposals may deliberately fail validation and remain inspectable.
    const effect = validatedEffect(record);
    if (effect) {
      if (!originals.size || !edited.size)
        throw new Error('Validated comparison lacks its source worlds.');
      const patched = new Map(originals);
      for (const edit of record.edits)
        patched.set(
          edit.sentence_id,
          applySourceEdit(patched.get(edit.sentence_id), edit),
        );
      for (const [sid, expected] of patched)
        if (edited.get(sid) !== expected)
          throw new Error('Edited world does not match its patch.');
    }
    return { record, effect };
  }
  return async function query(op, args = {}) {
    if (args.revision && args.revision !== revision)
      throw new Error('Reopen the selected graph revision.');
    switch (op) {
      case 'catalog':
        return {
          revision,
          graphId: manifest.graph_id,
          releaseId: manifest.release_id,
          documents,
          concepts: graph.concepts,
          counts: manifest.counts,
          statuses: manifest.counterfactual_status_counts,
          coverage,
          followups,
        };
      case 'search': {
        const needle = (args.q || '').trim().toLowerCase();
        const posting = args.concept
          ? new Set(indexes.sentence_ids_by_concept[args.concept] || [])
          : null;
        return page(
          graph.sentences
            .filter(
              (s) =>
                (!args.doc || args.doc === s.doc_id) &&
                (!posting || posting.has(s.id)) &&
                (!needle ||
                  s.id.toLowerCase().includes(needle) ||
                  s.text.toLowerCase().includes(needle)),
            )
            .map(brief),
          args.offset,
        );
      }
      case 'source':
        return source(args.id);
      case 'agenda':
        return agenda(args.doc, args.concept);
      case 'case':
        return exportCase(
          visibility,
          manifest,
          revision,
          agenda(args.doc, args.concept),
          index,
          { doc: args.doc || '', concept: args.concept || '' },
        );
      case 'neighbors':
        return neighbors(args.id, args.filter || 'all', args.tier, args.offset);
      case 'pair':
        return pair(args.id);
      case 'comparison':
        return comparison(args.id);
      case 'packet':
        return makePacket(
          source(args.id),
          args.pair ? pair(args.pair) : null,
          index,
          revision,
          evidence,
        );
      default:
        throw new Error('Unknown graph operation.');
    }
  };
}

function makePacket(
  { row, parent, document, acts },
  pair,
  index,
  revision,
  verify,
) {
  if (pair && ![pair.review.source, pair.review.target].includes(row.id))
    throw new Error('Select a relationship incident to this source.');
  const focusActs = acts
    .filter(
      (a) =>
        a.source_sentence_id === row.id ||
        a.target_sentence_ids.includes(row.id),
    )
    .slice(0, 4);
  const claims = (pair?.edges || []).slice(0, 6);
  const ids = new Set([row.id]);
  for (const p of row.propositions) {
    for (const c of p.conditions || []) {
      if (!lookup(index.sentenceById, c.sentence_id).text.includes(c.quote))
        throw new Error('Condition quotation could not be verified.');
      ids.add(c.sentence_id);
    }
  }
  if (pair) {
    ids.add(pair.review.source);
    ids.add(pair.review.target);
  }
  for (const sibling of index.childrenByParent.get(parent.id) || []) {
    if (index.sentenceById.has(sibling)) ids.add(sibling);
  }
  row.propositions.forEach((p) =>
    p.evidence.forEach((span) => ids.add(verify(span).sentence_id)),
  );
  for (const claim of claims) {
    ids.add(claim.source);
    ids.add(claim.target);
    claim.scope_sentence_ids.forEach((id) => ids.add(id));
    claim.evidence.forEach((s) => ids.add(s.sentence_id));
  }
  for (const a of focusActs) {
    ids.add(a.source_sentence_id);
    [...a.target_sentence_ids, ...a.scope_sentence_ids].forEach((id) =>
      ids.add(id),
    );
    a.speaker_evidence.forEach((s) => ids.add(verify(s).sentence_id));
  }
  const sources = Array.from(ids).map((id) =>
    brief(lookup(index.sentenceById, id)),
  );
  const packet = {
    revision,
    anchor: row.id,
    filename: document.filename,
    paragraph: parent.text,
    sources,
    propositions: row.propositions,
    acts: focusActs,
    claims,
    selectedAssessment: pair
      ? {
          pairId: pair.review.pair_id,
          source: pair.review.source,
          target: pair.review.target,
          relation: pair.review.relation_type,
          direction: pair.review.direction,
          status: pair.review.status,
          resolution: pair.review.resolution_status,
          tier: pair.review.tier,
          matchedConcepts: pair.query.matched_concepts,
        }
      : null,
  };
  if (JSON.stringify(packet).length > 72_000)
    throw new Error(
      'This neighborhood exceeds the chat context budget. Select a smaller source or clear the relationship.',
    );
  return packet;
}
