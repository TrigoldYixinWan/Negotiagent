'use client';
import { useEffect, useId, useState } from 'react';
import type {
  Comparison,
  Neighbor,
  Page,
  Pair,
  Query,
  Source,
} from '@/lib/graded-client';

export const button =
  'rounded-lg border bg-card px-3 py-2 text-sm font-medium hover:bg-muted disabled:opacity-45';
export const input =
  'w-full min-w-0 rounded-lg border bg-background px-3 py-2 text-sm';
export const panel = 'min-w-0 rounded-xl border bg-card p-4 sm:p-5';
export const muted = 'text-xs leading-5 text-muted-foreground';
export const human = (s: string) => s.replaceAll('_', ' ');
export function useRead<T>(
  query: Query,
  op: string,
  args: Record<string, string>,
  enabled = true,
) {
  const key = JSON.stringify([op, args, enabled]);
  const [record, setRecord] = useState<{
    key: string;
    data?: T;
    error?: string;
  }>();
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const [method, params] = JSON.parse(key);
    query<T>(method, params).then(
      (data) => {
        if (live) setRecord({ key, data });
      },
      (e) => {
        if (live) setRecord({ key, error: e.message });
      },
    );
    return () => {
      live = false;
    };
  }, [query, key, enabled]);
  return record?.key === key ? record : undefined;
}
export function Pager({
  total,
  offset,
  onChange,
}: {
  total: number;
  offset: number;
  onChange: (v: number) => void;
}) {
  if (!total) return <p className={muted}>No matches in this selection.</p>;
  return (
    <div className="flex items-center justify-between gap-2 pt-2 text-xs">
      <button
        type="button"
        className={button}
        disabled={!offset}
        onClick={() => onChange(Math.max(0, offset - 20))}
      >
        Previous
      </button>
      <span>
        {offset + 1}–{Math.min(total, offset + 20)} of {total}
      </span>
      <button
        type="button"
        className={button}
        disabled={offset + 20 >= total}
        onClick={() => onChange(offset + 20)}
      >
        Next
      </button>
    </div>
  );
}
export function SourceLink({
  id,
  jump,
}: {
  id: string;
  jump: (id: string) => void;
}) {
  return (
    <button
      type="button"
      className="mr-2 text-xs font-medium text-primary underline underline-offset-2"
      onClick={() => jump(id)}
    >
      {id}
    </button>
  );
}
function ConnectionMap({
  anchor,
  rows,
  selected,
  choose,
}: {
  anchor: string;
  rows: Neighbor[];
  selected: string;
  choose: (id: string) => void;
}) {
  const marker = useId().replaceAll(':', '');
  const visible = rows.filter((r) => r.arrow).slice(0, 4);
  if (!visible.length) return null;
  const height = visible.length * 48 + 12,
    mid = height / 2;
  return (
    <figure className="my-3 rounded-lg border bg-muted/25 p-2">
      <figcaption className={muted}>
        Local graph · {visible.length} displayed{' '}
        {visible.length === 1 ? 'claim' : 'claims'}
      </figcaption>
      <svg
        viewBox={`0 0 410 ${height}`}
        className="w-full"
        aria-label="Selected source and connected passages"
      >
        <defs>
          <marker
            id={marker}
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="5"
            markerHeight="5"
            orient="auto-start-reverse"
          >
            <path d="M0 0L10 5L0 10" fill="currentColor" />
          </marker>
        </defs>
        <rect
          x="1"
          y={mid - 14}
          width="100"
          height="28"
          rx="7"
          fill="var(--primary)"
        />
        <text
          x="51"
          y={mid + 4}
          textAnchor="middle"
          fontSize="11"
          fill="var(--primary-foreground)"
        >
          {anchor}
        </text>
        {visible.map((r, i) => {
          const y = 30 + i * 48,
            forward = r.arrow!.from === anchor;
          return (
            <g key={r.id}>
              <path
                d={`M104 ${mid} C150 ${mid} 150 ${y} 186 ${y}`}
                fill="none"
                stroke="currentColor"
                opacity=".65"
                markerStart={
                  r.arrow!.directed && !forward ? `url(#${marker})` : undefined
                }
                markerEnd={
                  r.arrow!.directed && forward ? `url(#${marker})` : undefined
                }
              />
              <g
                role="button"
                tabIndex={0}
                style={{ cursor: 'pointer' }}
                aria-label={'Inspect ' + human(r.type) + ' with ' + r.other}
                onClick={() => choose(r.pairId)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    choose(r.pairId);
                  }
                }}
              >
                <rect
                  x="189"
                  y={y - 20}
                  width="216"
                  height="39"
                  rx="6"
                  fill={selected === r.pairId ? 'var(--accent)' : 'var(--card)'}
                  stroke="var(--border)"
                />
                <text x="198" y={y - 4} fontSize="12" fill="currentColor">
                  {human(r.type)}
                </text>
                <text
                  x="198"
                  y={y + 11}
                  fontSize="10"
                  fill="var(--muted-foreground)"
                >
                  {r.other} ·{' '}
                  {r.arrow!.directed
                    ? forward
                      ? 'outgoing'
                      : 'incoming'
                    : 'symmetric'}
                </text>
              </g>
            </g>
          );
        })}
      </svg>
    </figure>
  );
}
function Worlds({ value }: { value: Comparison }) {
  const { record: r, effect } = value;
  return (
    <section
      className="mt-4 space-y-3 rounded-lg border bg-muted/30 p-3 text-sm"
      aria-label="Hypothetical comparison"
    >
      <h4 className="font-semibold">
        Hypothetical comparison · {human(r.status)}
      </h4>
      {r.probe && (
        <p>
          <strong>Fixed probe</strong> · {r.probe}
        </p>
      )}
      {r.opposing_target && <p>Opposing target · {r.opposing_target}</p>}
      <p>{r.validation?.rationale || r.rationale}</p>
      {r.target_binding_note && (
        <p className={muted}>{r.target_binding_note}</p>
      )}
      {r.original_text && (
        <div className="grid gap-3 md:grid-cols-2">
          {[
            ['Original packet', r.original_text],
            ['Edited packet', r.edited_text],
          ].map(([title, text]) => (
            <details key={title} className="min-w-0">
              <summary className="cursor-pointer font-medium">{title}</summary>
              <p className="mt-2 whitespace-pre-wrap break-words">
                {text || 'Unavailable'}
              </p>
            </details>
          ))}
        </div>
      )}
      {r.edits?.map((e, i) => (
        <p key={i} className="break-words">
          {e.sentence_id} · <del>{e.old_text}</del> → <ins>{e.new_text}</ins>
        </p>
      ))}
      <p className={muted}>
        Edit valid · {String(r.edit_valid ?? 'unknown')} &nbsp; Binding ·{' '}
        {String(r.binding_ok ?? 'unknown')} &nbsp; Scope ·{' '}
        {String(r.scope_ok ?? 'unknown')}
      </p>
      {!!r.preserved_conditions?.length && (
        <p>Preserved conditions · {r.preserved_conditions.join(' · ')}</p>
      )}
      {effect ? (
        <table className="text-left text-xs">
          <caption className="text-left">
            Model judgments for this text edit
          </caption>
          <thead>
            <tr>
              {['Channel', 'Original', 'Edited', 'Change'].map((v) => (
                <th className="pr-4" key={v}>
                  {v}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[
              [
                'Support',
                r.original_support,
                r.edited_support,
                effect.supportChange,
              ],
              [
                'Refutation',
                r.original_refutation,
                r.edited_refutation,
                effect.refutationChange,
              ],
            ].map(([k, a, b, d]) => (
              <tr key={k}>
                <th>{k}</th>
                <td>{a}</td>
                <td>{b}</td>
                <td>
                  {Number(d) > 0 ? '+' : ''}
                  {d}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>No validated effect for this screening.</p>
      )}
      {r.validation?.evidence?.map((e, i) => (
        <blockquote key={i} className="border-l-2 pl-3">
          <span className={muted}>
            {e.world} world · {e.channel} · {e.sentence_id}
          </span>
          <br />
          {e.quote}
        </blockquote>
      ))}
    </section>
  );
}
export function PairInspector({
  query,
  id,
  jump,
}: {
  query: Query;
  id: string;
  jump: (id: string) => void;
}) {
  const item = useRead<Pair>(query, 'pair', { id });
  const [show, setShow] = useState(false);
  const cf = item?.data?.comparison;
  const worlds = useRead<Comparison>(
    query,
    'comparison',
    { id: cf?.cf_id || '' },
    Boolean(cf && show),
  );
  if (!item?.data) return <p role="status">{item?.error || 'Reading pair…'}</p>;
  const p = item.data;
  return (
    <div className="mt-3 space-y-3 border-t pt-4 text-sm">
      <h4 className="font-semibold">Pair assessment</h4>
      <p>
        <SourceLink id={p.review.source} jump={jump} />
        <SourceLink id={p.review.target} jump={jump} />
      </p>
      <p className={muted}>
        {human(p.review.relation_type)} · {p.review.status} ·{' '}
        {p.review.resolution_status} · {human(p.query.matching_tier)}
      </p>
      {p.edges.map((e) => (
        <div
          className="rounded-md border-l-2 border-primary/40 pl-3"
          key={e.edge_id}
        >
          <p>
            <strong>{human(e.relation_type)}</strong> ·{' '}
            {e.primary ? 'Primary' : 'Additional'} · {e.status}
          </p>
          <p>
            {e.assertor} · {e.rationale}
          </p>
          {e.evidence.map((s, i) => (
            <div key={i}>
              <SourceLink id={s.sentence_id} jump={jump} />
              <q>{s.quote}</q>
            </div>
          ))}
          <p className={muted}>Scope · {e.scope_sentence_ids.join(', ')}</p>
        </div>
      ))}
      <details>
        <summary className="cursor-pointer">
          Inspect query and claim records
        </summary>
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all text-xs">
          {JSON.stringify(
            { query: p.query, review: p.review, claims: p.edges },
            null,
            2,
          )}
        </pre>
      </details>
      {cf && (
        <button
          className={button}
          aria-expanded={show}
          onClick={() => setShow(!show)}
        >
          {show ? 'Hide' : 'Inspect'} comparison · {human(cf.status)}
        </button>
      )}
      {show &&
        (worlds?.data ? (
          <Worlds value={worlds.data} />
        ) : (
          <p role="status">{worlds?.error || 'Reading comparison…'}</p>
        ))}
    </div>
  );
}
export function Inspector({
  query,
  source,
  jump,
  pair,
  choose,
}: {
  query: Query;
  source: Source;
  jump: (s: string) => void;
  pair: string;
  choose: (s: string) => void;
}) {
  const [filter, setFilter] = useState('claims'),
    [tier, setTier] = useState(''),
    [offset, setOffset] = useState(0);
  const { row, parent } = source;
  const n = useRead<Page<Neighbor>>(query, 'neighbors', {
    id: row.id,
    filter,
    tier,
    offset: String(offset),
  });
  const chars = Array.from(parent.text);
  return (
    <section className={panel + ' space-y-4'} aria-label="Evidence inspector">
      <div>
        <p className={muted}>
          {source.document.filename} · {parent.source_part}
        </p>
        <h2 className="mt-1 text-lg font-semibold">Source passage</h2>
      </div>
      <blockquote className="border-l-2 border-primary pl-4 leading-7">
        {row.text}
      </blockquote>
      <p className={muted}>
        {row.id} · {row.unit_kind}
      </p>
      <details>
        <summary className="cursor-pointer text-sm">
          Read full paragraph
        </summary>
        <p className="mt-2 whitespace-pre-wrap text-sm leading-6">
          {chars.slice(0, row.start).join('')}
          <mark>{chars.slice(row.start, row.end).join('')}</mark>
          {chars.slice(row.end).join('')}
        </p>
      </details>
      <details>
        <summary className="cursor-pointer text-sm">
          Propositions and functions (
          {row.propositions.length + source.acts.length})
        </summary>
        {row.propositions.map((p, i) => (
          <p key={i} className="mt-3 text-sm">
            {p.speaker} · {p.text}{' '}
            <span className={muted}>
              ({[p.modality, p.polarity].filter(Boolean).join(', ')})
            </span>
            {p.conditions?.map((s, i) => (
              <span key={i} className="block">
                Condition · <q>{s.quote}</q>{' '}
                <SourceLink id={s.sentence_id} jump={jump} />
              </span>
            ))}
          </p>
        ))}
        {source.acts.map((a) => (
          <div
            key={a.function_id}
            className="mt-3 space-y-1 border-t pt-2 text-sm"
          >
            <p>
              <b>{human(a.function_type)}</b> · {a.status}
            </p>
            <p>
              {a.speaker} · speaker {a.speaker_resolution}
            </p>
            <q>{a.source_quote}</q>
            <p>
              Source · <SourceLink id={a.source_sentence_id} jump={jump} />
            </p>
            <p>
              Targets ·{' '}
              {a.target_sentence_ids.map((k) => (
                <SourceLink key={k} id={k} jump={jump} />
              ))}
            </p>
            <p>
              Scope ·{' '}
              {a.scope_sentence_ids.map((k) => (
                <SourceLink key={k} id={k} jump={jump} />
              ))}
            </p>
            {a.condition_quotes.length > 0 && (
              <p>
                Conditions ·{' '}
                {a.condition_quotes
                  .map((v) => (typeof v === 'string' ? v : JSON.stringify(v)))
                  .join(' · ')}
              </p>
            )}
            {a.speaker_evidence.map((s, i) => (
              <p key={i}>
                <SourceLink id={s.sentence_id} jump={jump} />
                <q>{s.quote}</q>
              </p>
            ))}
            <p className={muted}>{a.resolution_note}</p>
          </div>
        ))}
      </details>
      <div className="border-t pt-4">
        <h3 className="font-semibold">Connections</h3>
        <div className="my-3 flex gap-2">
          <select
            aria-label="Relationship filter"
            className={input}
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setOffset(0);
            }}
          >
            {[
              ['claims', 'Claims and acts'],
              ['context', 'Topic and context'],
              ['all', 'All display edges'],
              ['assessment', 'Assessed pairs'],
            ].map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <select
            aria-label="Relationship tier"
            className={input}
            value={tier}
            onChange={(e) => {
              setTier(e.target.value);
              setOffset(0);
            }}
          >
            <option value="">All tiers</option>
            {['paragraph', 'document', 'corpus'].map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </div>
        {n?.data && (
          <ConnectionMap
            anchor={row.id}
            rows={n.data.rows}
            selected={pair}
            choose={choose}
          />
        )}
        <div className="max-h-60 space-y-1 overflow-y-auto">
          {n?.data?.rows.map((e) => (
            <button
              key={e.id}
              className={
                'block w-full rounded-md p-2 text-left text-sm hover:bg-muted ' +
                (pair === e.pairId ? 'bg-muted' : '')
              }
              onClick={() => choose(e.pairId)}
            >
              <b>{human(e.type)}</b> · {e.primary ? 'primary' : 'additional'}{' '}
              <span className={muted}>{e.status}</span>
              <span className={'block ' + muted}>
                {e.arrow
                  ? `${e.arrow.from} ${e.arrow.directed ? '→' : '↔'} ${e.arrow.to}`
                  : 'No directed claim'}
              </span>
            </button>
          ))}
        </div>
        {n?.data ? (
          <Pager total={n.data.total} offset={offset} onChange={setOffset} />
        ) : (
          <p role="status">{n?.error || 'Reading connections…'}</p>
        )}
        {pair && (
          <>
            <button
              className="mt-3 text-xs underline"
              onClick={() => choose('')}
            >
              Clear selected pair
            </button>
            <PairInspector key={pair} query={query} id={pair} jump={jump} />
          </>
        )}
      </div>
    </section>
  );
}
