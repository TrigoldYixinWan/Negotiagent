import { getLocalWorkspaceBase } from './workspace-client';

export type Span = {
  sentence_id: string;
  start: number;
  end: number;
  quote: string;
};
type Unit = {
  id: string;
  text: string;
  doc_id: string;
  parent_id: string;
  unit_kind: string;
  start: number;
  end: number;
  propositions: {
    text: string;
    speaker: string;
    modality: string;
    polarity?: string;
    conditions?: { sentence_id: string; quote: string }[];
    evidence: Span[];
  }[];
};
type Concept = { concept_id: string; label: string; resolution?: string };
type Document = { id: string; filename: string };
export type Catalog = {
  graphId: string;
  releaseId: string;
  revision: string;
  documents: Document[];
  concepts: Concept[];
  counts: Record<string, number>;
  statuses: Record<string, number>;
  coverage: Record<
    string,
    { reviewed?: number; universe?: number; unmatched?: number }
  >;
  followups: {
    id: string;
    topic: string;
    observation: string;
    sentence_id: string;
    latest_model_assessment: { pair_id: string };
  }[];
};
export type Source = {
  row: Unit;
  parent: { text: string; id: string; source_part: string };
  document: Document;
  concepts: Concept[];
  acts: {
    function_id: string;
    function_type: string;
    speaker: string;
    speaker_resolution: string;
    source_quote: string;
    source_sentence_id: string;
    target_sentence_ids: string[];
    scope_sentence_ids: string[];
    condition_quotes: unknown[];
    speaker_evidence: Span[];
    status: string;
    resolution_note: string;
  }[];
};
export type Page<T> = { rows: T[]; total: number; offset: number };
export type Hit = { id: string; text: string; doc: string; paragraph: string };
type Arrow = { from: string; to: string; directed: boolean } | null;
export type Neighbor = {
  id: string;
  pairId: string;
  type: string;
  arrow: Arrow;
  other: string;
  primary: boolean;
  status: string;
  tier: string;
};
export type Pair = {
  review: {
    source: string;
    target: string;
    status: string;
    resolution_status: string;
    relation_type: string;
  };
  query: { matched_concepts: string[]; matching_tier: string };
  edges: {
    edge_id: string;
    primary: boolean;
    relation_type: string;
    assertor: string;
    rationale: string;
    status: string;
    scope_sentence_ids: string[];
    evidence: Span[];
  }[];
  comparison: { cf_id: string; status: string } | null;
};
export type Comparison = {
  effect: { supportChange: number; refutationChange: number } | null;
  record: {
    status: string;
    probe?: string;
    opposing_target?: string;
    rationale: string;
    original_text?: string;
    edited_text?: string;
    edits?: { sentence_id: string; old_text: string; new_text: string }[];
    target_binding_note?: string;
    preserved_conditions?: string[];
    edit_valid?: boolean;
    binding_ok?: boolean;
    scope_ok?: boolean;
    original_support?: number;
    original_refutation?: number;
    edited_support?: number;
    edited_refutation?: number;
    validation?: {
      rationale?: string;
      evidence?: {
        world: string;
        sentence_id: string;
        quote: string;
        channel: string;
      }[];
    };
  };
};
export type Topic = {
  id: string;
  label: string;
  outlines: {
    id: string;
    text: string;
    speaker: string;
    modality: string;
    evidence: Span[];
  }[];
};
export type ChatLine = {
  role: 'user' | 'assistant';
  text: string;
  sourceIds: string[];
};
export type Query = <T>(
  op: string,
  args?: Record<string, string>,
) => Promise<T>;
export type Transport = { query: Query; close: () => void };
export function localTransport(): Transport {
  const base = new URL(getLocalWorkspaceBase());
  if (!['localhost', '127.0.0.1', '[::1]'].includes(base.hostname))
    throw new Error('Select a graph folder for this workspace host.');
  return {
    close: () => {},
    async query<T>(op: string, args: Record<string, string> = {}) {
      const url = new URL(base.href.replace(/\/$/, '') + '/release-graph');
      url.search = new URLSearchParams({ op, ...args }).toString();
      const res = await fetch(url, { cache: 'no-store' });
      const result = await res.json();
      if (!res.ok)
        throw new Error(
          (result as { error?: string })?.error ||
            'The local graph service is unavailable.',
        );
      return result as T;
    },
  };
}
export function folderTransport(files: File[]): Transport {
  const worker = new Worker('/graded/worker.mjs', { type: 'module' });
  const pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void }
  >();
  let seq = 0;
  const close = () => {
    worker.terminate();
    for (const c of pending.values())
      c.reject(new Error('Graph reader closed.'));
    pending.clear();
  };
  worker.onerror = close;
  worker.onmessage = ({ data }) => {
    const caller = pending.get(data.sequence);
    if (!caller) return;
    pending.delete(data.sequence);
    if (data.error) caller.reject(new Error(data.error));
    else caller.resolve(data.result);
  };
  return {
    close,
    query<T>(op: string, args = {}) {
      return new Promise<T>((resolve, reject) => {
        const sequence = ++seq;
        pending.set(sequence, { resolve: (v) => resolve(v as T), reject });
        worker.postMessage({
          sequence,
          op: op === 'catalog' && sequence === 1 ? 'open' : op,
          args,
          files: sequence === 1 ? files : undefined,
        });
      });
    },
  };
}
