/** Dependency-free integration helpers. Source offsets count Unicode code points. */
export function codePointSlice(text, start, end) {
  return Array.from(text).slice(start, end).join("");
}

export function applySourceEdit(text, edit) {
  const chars = Array.from(text);
  const length = Array.from(edit.old_text).length;
  if (chars.slice(edit.start, edit.start + length).join("") !== edit.old_text) {
    throw new Error("Patch does not match the original source at its code-point offset");
  }
  return [...chars.slice(0, edit.start), edit.new_text, ...chars.slice(edit.start + length)].join("");
}

export function validatedEffect(record) {
  const channels = ["original_support", "original_refutation", "edited_support", "edited_refutation"];
  if (record.status !== "validated" || record.edit_valid !== true ||
      record.binding_ok !== true || record.scope_ok !== true ||
      !channels.every(key => record[key] === 0 || record[key] === 1)) return null;
  const support = record.edited_support - record.original_support;
  const refutation = record.edited_refutation - record.original_refutation;
  if (record.raw_support_change !== support || record.raw_refutation_change !== refutation) {
    throw new Error("Stored raw changes disagree with validated channels");
  }
  return { supportChange: support, refutationChange: refutation };
}

/** Canonical endpoints remain stored separately; this object is a display view. */
export function semanticArrow(edge) {
  switch (edge.direction) {
    case "source_to_target": return { from: edge.source, to: edge.target, directed: true };
    case "target_to_source": return { from: edge.target, to: edge.source, directed: true };
    case "symmetric": return { from: edge.source, to: edge.target, directed: false };
    case "none": return null;
    default: throw new Error("Unknown semantic direction");
  }
}

export async function* loadNdjson(url, fetchImpl = fetch) {
  const response = await fetchImpl(url);
  if (!response.ok) throw new Error(`Cannot load ${url}: ${response.status}`);
  if (!response.body) {
    for (const line of (await response.text()).split(/\r?\n/)) if (line.trim()) yield JSON.parse(line);
    return;
  }
  const reader = response.body.getReader(), decoder = new TextDecoder("utf-8");
  let pending = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      pending += done ? decoder.decode() : decoder.decode(value, { stream: true });
      let newline;
      while ((newline = pending.indexOf("\n")) !== -1) {
        const line = pending.slice(0, newline).replace(/\r$/, "");
        pending = pending.slice(newline + 1);
        if (line.trim()) yield JSON.parse(line);
      }
      if (done) break;
    }
    if (pending.trim()) yield JSON.parse(pending);
  } finally { reader.releaseLock(); }
}

const push = (map, key, value) => {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(value);
};

/** Pass canonical collections or equivalently loaded split collections. */
export function buildIndexes(graph) {
  const hierarchy = graph.hierarchy?.nodes ?? graph.hierarchy_nodes ?? [];
  const result = {
    nodeById: new Map(hierarchy.map(n => [n.id, n])),
    sentenceById: new Map((graph.sentences ?? []).map(s => [s.id, s])),
    functionById: new Map((graph.functions ?? []).map(f => [f.function_id, f])),
    relationByPair: new Map((graph.relations ?? graph.pair_reviews ?? []).map(r => [r.pair_id, r])),
    queryByPair: new Map((graph.queries ?? []).map(q => [q.pair_id, q])),
    cfByPair: new Map((graph.counterfactuals ?? []).map(c => [c.pair_id, c])),
    cfById: new Map((graph.counterfactuals ?? []).map(c => [c.cf_id, c])),
    childrenByParent: new Map(), semanticEdgesByPair: new Map(), edgesBySentence: new Map(),
    functionsBySource: new Map(), functionsByTarget: new Map(), functionsByScope: new Map(),
  };
  for (const node of hierarchy) if (node.parent_id != null) push(result.childrenByParent, node.parent_id, node.id);
  for (const edge of graph.semantic_edges ?? []) {
    push(result.semanticEdgesByPair, edge.pair_id, edge);
    for (const id of new Set([edge.source, edge.target])) push(result.edgesBySentence, id, edge);
  }
  for (const f of graph.functions ?? []) {
    push(result.functionsBySource, f.source_sentence_id, f);
    for (const id of f.target_sentence_ids) push(result.functionsByTarget, id, f);
    for (const id of f.scope_sentence_ids) push(result.functionsByScope, id, f);
  }
  return result;
}
