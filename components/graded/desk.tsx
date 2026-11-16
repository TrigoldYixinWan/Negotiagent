'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Files, FolderOpen, Network, Send } from 'lucide-react';
import { WorkspaceHeader } from '@/components/workspace-header';
import {
  folderTransport,
  localTransport,
  type Catalog,
  type ChatLine,
  type Hit,
  type Page,
  type Query,
  type Source,
  type Topic,
  type Transport,
} from '@/lib/graded-client';
import {
  button,
  input,
  Inspector,
  muted,
  Pager,
  panel,
  SourceLink,
  useRead,
} from './inspect';

type Overlay = {
  agenda: Topic[];
  agendaScope?: string;
  chat: ChatLine[];
  notes: {
    source: string;
    kind: string;
    text: string;
    date: string;
    author: 'user';
  }[];
};
const empty = (): Overlay => ({ agenda: [], chat: [], notes: [] });
function readOverlay(key: string) {
  try {
    const v = JSON.parse(localStorage.getItem(key) || 'null');
    if (v && ['agenda', 'chat', 'notes'].every((k) => Array.isArray(v[k])))
      return v as Overlay;
  } catch {
    /* A new overlay can still be used in memory. */
  }
  return empty();
}
function Desk({ catalog: c, query }: { catalog: Catalog; query: Query }) {
  const [doc, setDoc] = useState(''),
    [concept, setConcept] = useState(''),
    [term, setTerm] = useState(''),
    [offset, setOffset] = useState(0);
  const [id, setId] = useState(''),
    [pair, setPair] = useState(''),
    [question, setQuestion] = useState(''),
    [note, setNote] = useState(''),
    [kind, setKind] = useState('Review note');
  const [busy, setBusy] = useState(''),
    [error, setError] = useState('');
  const key = 'accord:graded:' + c.revision;
  const [apiUrl, setUrl] = useState(''),
    [apiKey, setApiKey] = useState(''),
    [model, setModel] = useState('');
  const [overlay, setOverlay] = useState<Overlay>(() => readOverlay(key));
  const current = useRef(overlay);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  function save(update: (v: Overlay) => Overlay) {
    if (!mounted.current) return;
    const next = update(current.current);
    current.current = next;
    setOverlay(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      setError(
        'Device storage is full or unavailable. These changes are available in this tab only.',
      );
    }
  }
  const hits = useRead<Page<Hit>>(query, 'search', {
    doc,
    concept,
    q: term,
    offset: String(offset),
  });
  const source = useRead<Source>(query, 'source', { id }, Boolean(id));
  function jump(next: string) {
    setId(next);
    setPair('');
  }
  function clearSelection() {
    setOffset(0);
    jump('');
  }
  async function prepare() {
    setBusy('Preparing agenda…');
    setError('');
    try {
      const agenda = await query<Topic[]>('agenda', { doc, concept });
      const agendaScope = [
        c.documents.find((d) => d.id === doc)?.filename || 'All documents',
        c.concepts.find((k) => k.concept_id === concept)?.label ||
          'All concepts',
      ].join(' · ');
      save((v) => ({ ...v, agenda, agendaScope }));
      if (!id && agenda[0]?.outlines[0]) jump(agenda[0].outlines[0].id);
      if (!agenda.length)
        setError('No quote-backed propositions in the selected scope.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  }
  async function send() {
    if (!id || !question.trim() || busy) return;
    const text = question.trim(),
      anchor = id;
    setError('');
    setBusy('Waiting for LLM…');
    try {
      const packet = await query<Record<string, unknown>>('packet', {
        id: anchor,
        pair,
      });
      const agendaContext = current.current.agenda.flatMap((topic) =>
        topic.outlines
          .filter((o) => o.id === anchor)
          .map((o) => ({
            topic: topic.label,
            outline: o.text,
            sourceId: o.id,
          })),
      );
      const res = await fetch('/api/graph/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          packet: { ...packet, agendaContext },
          question: text,
          settings: apiUrl || apiKey || model ? { apiUrl, apiKey, model } : {},
          history: current.current.chat
            .slice(-6)
            .map((m) => ({ role: m.role, text: m.text.slice(0, 2500) })),
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        answer: string;
        sourceIds: string[];
      };
      if (!res.ok) throw new Error(data.error || 'Graph chat failed.');
      save((v) => ({
        ...v,
        chat: [
          ...v.chat,
          { role: 'user', text, sourceIds: [anchor] },
          { role: 'assistant', text: data.answer, sourceIds: data.sourceIds },
        ],
      }));
      setQuestion('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  }
  async function downloadCase() {
    setError('');
    setBusy('Exporting graph case…');
    try {
      const result = await query('case', { doc, concept });
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(result, null, 2)], {
          type: 'application/json',
        }),
      );
      const a = document.createElement('a');
      a.href = url;
      a.download = 'accord-graph-case.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  }
  return (
    <div className="space-y-4">
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(15rem,0.8fr)_minmax(20rem,1.3fr)_minmax(17rem,1fr)]">
        <section className={panel + ' space-y-3'} aria-label="Source index">
          <h2 className="flex items-center gap-2 font-semibold">
            <Files size={17} /> Source index
          </h2>
          <label className="block text-xs">
            Document
            <select
              className={input + ' mt-1'}
              value={doc}
              onChange={(e) => {
                setDoc(e.target.value);
                clearSelection();
              }}
            >
              <option value="">All documents</option>
              {c.documents.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.filename}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs">
            Concept
            <select
              className={input + ' mt-1'}
              value={concept}
              onChange={(e) => {
                setConcept(e.target.value);
                clearSelection();
              }}
            >
              <option value="">All concepts</option>
              {c.concepts.map((x) => (
                <option value={x.concept_id} key={x.concept_id}>
                  {x.label}
                  {x.resolution === 'unresolved_exact_only'
                    ? ' (exact only)'
                    : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs">
            Find a passage
            <input
              className={input + ' mt-1'}
              placeholder="Text or sentence ID"
              value={term}
              onChange={(e) => {
                setTerm(e.target.value);
                setOffset(0);
              }}
            />
          </label>
          <div className="max-h-72 overflow-y-auto lg:max-h-[45vh]">
            {hits?.data?.rows.map((h) => (
              <button
                key={h.id}
                type="button"
                aria-pressed={h.id === id}
                className={
                  'block w-full rounded-lg p-2 text-left hover:bg-muted ' +
                  (id === h.id ? 'bg-muted' : '')
                }
                onClick={() => jump(h.id)}
              >
                <span className={muted}>{h.id}</span>
                <span className="line-clamp-2 text-sm">{h.text}</span>
              </button>
            ))}
          </div>
          {hits?.data ? (
            <Pager
              total={hits.data.total}
              offset={offset}
              onChange={setOffset}
            />
          ) : (
            <p role="status">{hits?.error || 'Reading source index…'}</p>
          )}
        </section>
        <div className="space-y-4">
          <section className={panel} aria-label="Graph agenda">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">Agenda</h2>
              <button
                className="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
                disabled={Boolean(busy)}
                onClick={prepare}
              >
                Prepare agenda
              </button>
            </div>
            {overlay.agenda.length ? (
              <div className="mt-4 space-y-4">
                {overlay.agendaScope && (
                  <p className={muted}>{overlay.agendaScope}</p>
                )}
                {overlay.agenda.map((t) => (
                  <div key={t.id}>
                    <h3 className="font-medium">{t.label}</h3>
                    <ul className="mt-1 list-disc space-y-1 pl-5 text-sm leading-6">
                      {t.outlines.map((o) => (
                        <li key={o.id}>
                          {o.text} <SourceLink id={o.id} jump={jump} />
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            ) : (
              <p className={'mt-3 ' + muted}>
                Prepare cited outlines from the selected document and concept.
              </p>
            )}
          </section>
          {source?.data ? (
            <Inspector
              key={id}
              query={query}
              source={source.data}
              jump={jump}
              pair={pair}
              choose={setPair}
            />
          ) : (
            <section className={panel}>
              <h2 className="font-semibold">Source passage</h2>
              <p className={'mt-2 ' + muted}>
                {id
                  ? source?.error || 'Reading source…'
                  : 'Select a passage to inspect its context and connections.'}
              </p>
            </section>
          )}
        </div>
        <aside className="space-y-4">
          <section className={panel}>
            <h2 className="text-lg font-semibold">Graph assistant</h2>
            <details className="mt-2">
              <summary className={'cursor-pointer ' + muted}>
                API settings
              </summary>
              <div className="mt-2 space-y-2">
                <label className="block text-xs">
                  Model endpoint
                  <input
                    className={input}
                    type="url"
                    value={apiUrl}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="Use server configuration"
                  />
                </label>
                <label className="block text-xs">
                  Model name
                  <input
                    className={input}
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                  />
                </label>
                <label className="block text-xs">
                  API key
                  <input
                    className={input}
                    type="password"
                    autoComplete="off"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                  />
                </label>
              </div>
            </details>
            <p className={'mt-1 ' + muted}>
              {id
                ? 'Selected passage · ' + id
                : 'Select a passage to start a discussion.'}
            </p>
            <div
              className="my-3 max-h-80 space-y-3 overflow-y-auto"
              aria-label="Conversation"
            >
              {overlay.chat.map((m, i) => (
                <div className="rounded-lg bg-muted/50 p-3 text-sm" key={i}>
                  <strong className="text-xs">
                    {m.role === 'user' ? 'You' : 'Assistant interpretation'}
                  </strong>
                  <p className="whitespace-pre-wrap">{m.text}</p>
                  {m.sourceIds.map((k) => (
                    <SourceLink key={k} id={k} jump={jump} />
                  ))}
                </div>
              ))}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
              className="space-y-2"
            >
              <textarea
                aria-label="Graph question"
                className={input + ' min-h-20'}
                placeholder="Ask about this passage or its selected relationship…"
                maxLength={2400}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
              />
              <button
                className={button + ' inline-flex items-center gap-2'}
                disabled={!id || !question.trim() || Boolean(busy)}
              >
                <Send size={14} /> Ask assistant
              </button>
              <p className={muted}>
                Sends this neighborhood and recent conversation to the
                configured model.
              </p>
            </form>
            {busy && (
              <p role="status" className="mt-2 text-sm">
                {busy}
              </p>
            )}
            {error && (
              <p role="alert" className="mt-2 text-sm text-destructive">
                {error}
              </p>
            )}
          </section>
          <details className={panel}>
            <summary className="cursor-pointer font-medium">
              Research notes ({overlay.notes.length})
            </summary>
            <form
              className="mt-3 space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!note.trim() || !id) return;
                save((v) => ({
                  ...v,
                  notes: [
                    ...v.notes,
                    {
                      source: id,
                      kind,
                      text: note.trim(),
                      date: new Date().toISOString(),
                      author: 'user',
                    },
                  ],
                }));
                setNote('');
              }}
            >
              <select
                className={input}
                aria-label="Note type"
                value={kind}
                onChange={(e) => setKind(e.target.value)}
              >
                {[
                  'Review note',
                  'Proposal',
                  'Hypothesis',
                  'User correction',
                ].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
              <textarea
                aria-label="Note text"
                className={input}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Add a note about the selected source"
              />
              <button className={button} disabled={!id || !note.trim()}>
                Save note
              </button>
            </form>
            {overlay.notes.map((n, i) => (
              <p className="mt-3 break-words text-sm" key={i}>
                <strong>{n.kind}</strong> · {n.text}{' '}
                <SourceLink id={n.source} jump={jump} />
              </p>
            ))}
            <p className={'mt-2 ' + muted}>
              Notes, agenda and chat are saved on this device for this release.
            </p>
          </details>
        </aside>
      </div>
      <details className={panel}>
        <summary className="cursor-pointer font-medium">
          Coverage and open review items
        </summary>
        <div className="mt-3 space-y-2 text-sm">
          <button
            className={button}
            disabled={Boolean(busy)}
            onClick={downloadCase}
          >
            Export research case for current filters
          </button>
          <p>
            {c.counts.pair_reviews.toLocaleString()} assessed pairs ·{' '}
            {c.counts.semantic_edges.toLocaleString()} display edges ·{' '}
            {c.counts.functions} functional acts
          </p>
          <p>
            {Object.entries(c.statuses)
              .map(
                ([k, v]) => v.toLocaleString() + ' ' + k.replaceAll('_', ' '),
              )
              .join(' · ')}
          </p>
          {['paragraph', 'document', 'corpus'].map((k) => (
            <p key={k}>
              {k} · {c.coverage[k]?.reviewed} assessed of{' '}
              {c.coverage[k]?.universe} eligible pairs
            </p>
          ))}
          {c.followups.map((f) => (
            <div key={f.id}>
              <strong>
                {f.id} · {f.topic}
              </strong>
              <p>{f.observation}</p>
              <button
                className="text-primary underline"
                onClick={() => {
                  setId(f.sentence_id);
                  setPair(f.latest_model_assessment.pair_id);
                }}
              >
                Inspect {f.sentence_id}
              </button>
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}
export default function GraphDesk() {
  const [connection, setConnection] = useState<{
    catalog: Catalog;
    query: Query;
    mode: string;
    serial: number;
  } | null>(null);
  const [status, setStatus] = useState(''),
    [opening, setOpening] = useState(false);
  const [local, setLocal] = useState(false);
  const file = useRef<HTMLInputElement>(null),
    active = useRef<Transport | null>(null),
    request = useRef(0),
    attempt = useRef<Transport | null>(null);
  const connect = useCallback(async (files?: File[]) => {
    const sequence = ++request.current;
    attempt.current?.close();
    attempt.current = null;
    setOpening(true);
    setStatus('Opening graph…');
    let transport: Transport | undefined;
    try {
      transport = files ? folderTransport(files) : localTransport();
      attempt.current = transport;
      const catalog = await transport.query<Catalog>('catalog');
      if (sequence !== request.current) {
        transport.close();
        return;
      }
      active.current?.close();
      active.current = transport;
      attempt.current = null;
      const opened = transport;
      setConnection({
        catalog,
        mode: files ? 'Selected folder' : 'Local workspace',
        serial: sequence,
        query: (op, args) =>
          opened.query(op, { ...args, revision: catalog.revision }),
      });
      setStatus('');
    } catch (e) {
      transport?.close();
      if (sequence === request.current)
        setStatus(
          files
            ? (e as Error).message
            : 'Local release unavailable. Open the extracted graph folder or start the workspace service.',
        );
    } finally {
      if (sequence === request.current) setOpening(false);
    }
  }, []);
  useEffect(() => {
    if (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
      setLocal(true);
      void connect();
    }
    return () => {
      request.current++;
      active.current?.close();
      attempt.current?.close();
    };
  }, [connect]);
  return (
    <main className="min-h-screen bg-background">
      <WorkspaceHeader active="graph" />
      <div className="mx-auto max-w-[1560px] space-y-5 px-4 py-6 lg:px-6">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
              <Network size={23} className="text-primary" /> Negotiation graph
            </h1>
            <p className={'mt-1 ' + muted}>
              {connection
                ? `${connection.mode} · ${connection.catalog.releaseId} · ${connection.catalog.documents.length} documents · ${connection.catalog.counts.sentences} source units`
                : 'Open a graded graph release to prepare an agenda and explore the supporting evidence.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              className={button + ' inline-flex items-center gap-2'}
              onClick={() => file.current?.click()}
            >
              <FolderOpen size={16} />
              Open graph folder
            </button>
            <input
              type="file"
              ref={file}
              aria-label="Extracted graph folder"
              className="sr-only"
              tabIndex={-1}
              {...{ webkitdirectory: '' }}
              multiple
              onChange={(e) => {
                const files = Array.from(e.target.files || []);
                if (files.length) void connect(files);
                e.target.value = '';
              }}
            />
            {local && (
              <button
                className={button}
                disabled={opening}
                onClick={() => void connect()}
              >
                Connect local service
              </button>
            )}
          </div>
        </header>
        {status && (
          <p role="status" className="rounded-lg border bg-card p-3 text-sm">
            {status}
          </p>
        )}
        {connection ? (
          <Desk
            key={connection.serial}
            catalog={connection.catalog}
            query={connection.query}
          />
        ) : (
          <div className={panel}>
            <h2 className="font-semibold">Select a release</h2>
            <p className="mt-2 text-sm">
              Choose the folder containing manifest.json and the data directory.
              Folder browsing runs on this device.
            </p>
          </div>
        )}
      </div>
    </main>
  );
}
