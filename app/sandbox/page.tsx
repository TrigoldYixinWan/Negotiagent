'use client';

import { useCallback, useState } from 'react';
import { WorkspaceHeader } from '@/components/workspace-header';
import { Agenda } from '@/components/session/agenda';
import { projectAgenda } from '@/lib/negotiation-graph';
import { ResearchLearning } from '@/components/research-learning';
import type {
  DatasetEntry,
  ExperimentRun,
  MappingCandidate,
  MappingStage,
  PreferenceChoice,
  PreferenceTask,
} from '@/lib/sandbox/types';

const control = 'rounded-lg border border-border bg-card px-3 py-2 text-sm';
const button =
  'rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50';

function Candidate({ candidate }: { candidate: MappingCandidate }) {
  const values =
    candidate.stage === 'D2T'
      ? candidate.topics.map((n) => ({
          id: n.id,
          label: n.label,
          detail: n.description,
        }))
      : candidate.stage === 'T2A'
        ? candidate.arguments.map((n) => ({
            id: n.id,
            label: n.outline,
            detail: n.claim,
          }))
        : candidate.evidence.map((n) => ({
            id: n.id,
            label: n.quote,
            detail: `${n.relation} · ${n.documentId} · ${n.chunkId} [${n.start}, ${n.end})`,
          }));
  return (
    <>
      <ul className="space-y-3">
        {values.map((v) => (
          <li key={v.id}>
            <p className="text-sm font-medium leading-6">{v.label}</p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              {v.detail}
            </p>
          </li>
        ))}
      </ul>
      <details className="mt-4">
        <summary className="cursor-pointer text-xs text-muted-foreground">
          Inspect structure
        </summary>
        <pre className="mt-2 overflow-auto whitespace-pre-wrap text-xs">
          {JSON.stringify(candidate, null, 2)}
        </pre>
      </details>
    </>
  );
}

export default function SandboxPage() {
  const [token, setToken] = useState(''),
    [connected, setConnected] = useState(false),
    [busy, setBusy] = useState(''),
    [notice, setNotice] = useState(''),
    [error, setError] = useState(false);
  const [cases, setCases] = useState<DatasetEntry[]>([]),
    [tags, setTags] = useState<string[]>([]),
    [tab, setTab] = useState<'learning' | 'annotate' | 'evaluate'>('learning'),
    [engine, setEngine] = useState('mock');
  const [stage, setStage] = useState<MappingStage>('D2T'),
    [caseId, setCaseId] = useState('synthetic-water-train'),
    [evaluationCase, setEvaluationCase] = useState('synthetic-water-dev');
  const [targets, setTargets] = useState<{ id: string; label: string }[]>([]),
    [targetId, setTargetId] = useState('');
  const [task, setTask] = useState<PreferenceTask | null>(null),
    [choice, setChoice] = useState<PreferenceChoice | null>(null),
    [custom, setCustom] = useState(''),
    [reasons, setReasons] = useState<string[]>([]),
    [note, setNote] = useState(''),
    [annotator, setAnnotator] = useState(''),
    [validated, setValidated] = useState(false);
  const [run, setRun] = useState<ExperimentRun | null>(null),
    [memory, setMemory] = useState<unknown>(null),
    [calibration, setCalibration] = useState<unknown>(null),
    [configText, setConfigText] = useState('');
  const api = useCallback(
    async (body?: unknown) => {
      const response = await fetch('/api/sandbox', {
        method: body ? 'POST' : 'GET',
        headers: {
          authorization: `Bearer ${token}`,
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const raw = await response.text();
      let data;
      try {
        data = JSON.parse(raw);
      } catch {
        data = { error: raw };
      }
      if (!response.ok)
        throw new Error(data.error || 'Sandbox request failed.');
      return data;
    },
    [token],
  );
  async function act(label: string, work: () => Promise<void>) {
    setBusy(label);
    setNotice('');
    setError(false);
    try {
      await work();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Sandbox request failed.');
      setError(true);
    } finally {
      setBusy('');
    }
  }
  function configuration() {
    return configText.trim() ? JSON.parse(configText) : undefined;
  }
  async function refresh() {
    const result = await api();
    setCases(result.cases);
    setTags(result.reasonTags);
    setConnected(true);
  }
  async function next() {
    const result = await api({
      action: 'next',
      stage,
      caseId,
      engine,
      config: configuration(),
      ...(stage === 'T2A' && targetId
        ? { topicId: targetId }
        : stage === 'A2E' && targetId
          ? { argumentId: targetId }
          : {}),
    });
    setTask(result.task);
    setTags(result.task.reasonTaxonomy);
    setChoice(null);
    setReasons([]);
    setNote('');
    setValidated(false);
    setCustom(JSON.stringify(result.task.candidates.A, null, 2));
  }
  async function save() {
    if (!task || !choice) throw new Error('Select a preference first.');
    await api({
      action: 'annotate',
      taskId: task.id,
      config: configuration(),
      annotation: {
        choice,
        ...(choice === 'CUSTOM' ? { customCandidate: JSON.parse(custom) } : {}),
        reasonTags: reasons,
        note,
        annotatorId: annotator,
        validation: validated ? 'validated' : 'pending',
        audit: validated ? 'ACCEPT' : undefined,
      },
    });
    setTask(null);
    await next();
    setNotice('Preference saved. The next task is ready.');
  }
  function download() {
    if (!run) return;
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(run, null, 2)], { type: 'application/json' }),
    );
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `sandbox-${run.manifest.runId}.json`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <main className="min-h-screen bg-background text-foreground">
      <WorkspaceHeader active="sandbox" />
      <div className="mx-auto max-w-7xl space-y-5 px-4 py-6 lg:px-6">
        <div>
          <p className="text-xs font-medium uppercase tracking-widest text-primary">
            Research workspace
          </p>
          <h1 className="mt-1 text-2xl font-semibold">Sandbox</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Annotate structural preferences and evaluate document → topic →
            argument → evidence mappings.
          </p>
          <a href="/graph" className="text-sm font-medium text-primary underline underline-offset-2">Inspect the released source graph</a>
        </div>
        {!connected ? (
          <form
            className="max-w-xl space-y-4 rounded-2xl border bg-card p-6"
            onSubmit={(e) => {
              e.preventDefault();
              void act('Connecting…', refresh);
            }}
          >
            <h2 className="font-semibold">Researcher access</h2>
            <p className="text-sm text-muted-foreground">
              Enable Sandbox and use a separate researcher token. Credentials
              stay in this tab’s memory.
            </p>
            <label className="block space-y-2 text-sm">
              <span>Researcher token</span>
              <input
                type="password"
                autoComplete="off"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                className={`${control} w-full`}
              />
            </label>
            <button className={button} disabled={Boolean(busy) || !token}>
              Open workbench
            </button>
          </form>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-3">
              <button
                className={button}
                disabled={Boolean(busy)}
                onClick={() =>
                  void act('Loading synthetic fixtures…', async () => {
                    await api({ action: 'bootstrap' });
                    await refresh();
                    setNotice(
                      'Synthetic cases and example annotations loaded.',
                    );
                  })
                }
              >
                Load synthetic fixture
              </button>
              <label className="flex items-center gap-2 text-sm">
                Model
                <select
                  className={control}
                  value={engine}
                  onChange={(e) => {
                    setEngine(e.target.value);
                    setTargets([]);
                    setTargetId('');
                    setTask(null);
                  }}
                >
                  <option value="mock">Deterministic mock</option>
                  <option value="real">Configured LLM</option>
                </select>
              </label>
              <button
                className={`${button} ml-auto`}
                onClick={() => {
                  setConnected(false);
                  setToken('');
                  setTask(null);
                  setRun(null);
                }}
              >
                Lock workspace
              </button>
            </div>
            <details className="rounded-xl border bg-card px-4 py-3">
              <summary className="cursor-pointer text-sm">
                Experiment configuration
              </summary>
              <p className="mt-2 text-xs text-muted-foreground">
                Empty uses versioned demonstration settings. Paste a complete
                ExperimentConfig to change weights, thresholds, reason tags, and
                generation parameters. No Critic acceptance threshold is
                assumed.
              </p>
              <textarea
                className={`${control} mt-3 min-h-32 w-full font-mono text-xs`}
                aria-label="Experiment configuration JSON"
                value={configText}
                onChange={(e) => setConfigText(e.target.value)}
                placeholder="Optional ExperimentConfig JSON"
              />
            </details>
            <div
              className="flex gap-2"
              role="tablist"
              aria-label="Sandbox workflow"
            >
              <button
                role="tab"
                aria-selected={tab === 'learning'}
                className={button}
                onClick={() => setTab('learning')}
              >
                Learning loops
              </button>
              <button
                role="tab"
                aria-selected={tab === 'annotate'}
                className={button}
                onClick={() => setTab('annotate')}
              >
                Human feedback
              </button>
              <button
                role="tab"
                aria-selected={tab === 'evaluate'}
                className={button}
                onClick={() => setTab('evaluate')}
              >
                Evaluation
              </button>
            </div>
            {tab === 'learning' ? (
              <ResearchLearning
                api={api}
                engine={engine}
                configuration={configuration}
                onDatasetChange={refresh}
              />
            ) : tab === 'annotate' ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-end gap-3">
                  <label className="space-y-1 text-xs">
                    <span className="block">Case</span>
                    <select
                      aria-label="Annotation case"
                      className={control}
                      value={caseId}
                      onChange={(e) => {
                        setCaseId(e.target.value);
                        setTargets([]);
                        setTargetId('');
                        setTask(null);
                      }}
                    >
                      {cases
                        .filter((c) =>
                          ['preference_train', 'critic_validation'].includes(
                            c.split,
                          ),
                        )
                        .map((c) => (
                          <option key={c.caseId} value={c.caseId}>
                            {c.caseId} · {c.split}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label className="space-y-1 text-xs">
                    <span className="block">Mapping stage</span>
                    <select
                      aria-label="Mapping stage"
                      className={control}
                      value={stage}
                      onChange={(e) => {
                        setStage(e.target.value as MappingStage);
                        setTargets([]);
                        setTargetId('');
                        setTask(null);
                      }}
                    >
                      <option value="D2T">D2T · Documents → Topics</option>
                      <option value="T2A">T2A · Topic → Arguments</option>
                      <option value="A2E">A2E · Argument → Evidence</option>
                    </select>
                  </label>
                  {stage !== 'D2T' && (
                    <>
                      <button
                        className={button}
                        disabled={Boolean(busy) || !cases.length}
                        onClick={() =>
                          void act('Loading annotation targets…', async () => {
                            const data = await api({
                              action: 'targets',
                              stage,
                              caseId,
                              engine,
                              config: configuration(),
                            });
                            const rows =
                              stage === 'T2A'
                                ? data.topics.map(
                                    (t: { id: string; label: string }) => ({
                                      id: t.id,
                                      label: t.label,
                                    }),
                                  )
                                : data.arguments.map(
                                    (a: { id: string; outline: string }) => ({
                                      id: a.id,
                                      label: a.outline,
                                    }),
                                  );
                            setTargets(rows);
                            setTargetId(rows[0]?.id ?? '');
                          })
                        }
                      >
                        Load topics / arguments
                      </button>
                      {targets.length > 0 && (
                        <label className="space-y-1 text-xs">
                          <span className="block">Target to compare</span>
                          <select
                            aria-label="Preference target"
                            className={`${control} max-w-sm`}
                            value={targetId}
                            onChange={(e) => setTargetId(e.target.value)}
                          >
                            {targets.map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                    </>
                  )}
                  <button
                    className={button}
                    disabled={Boolean(busy) || !cases.length}
                    onClick={() => void act('Generating two candidates…', next)}
                  >
                    Next preference task
                  </button>
                </div>
                {task && (
                  <>
                    <section className="rounded-xl border bg-card p-4">
                      <h2 className="text-sm font-semibold">
                        Shared context · {task.stage}
                      </h2>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Both candidates use the same snapshot at turn{' '}
                        {task.context.snapshot.asOfTurn}.
                      </p>
                      {task.context.topic && (
                        <p className="mt-2 text-sm">
                          Topic: {task.context.topic.label}
                        </p>
                      )}
                      {task.context.argument && (
                        <p className="mt-2 text-sm">
                          Argument: {task.context.argument.claim}
                        </p>
                      )}
                      <details className="mt-3">
                        <summary className="cursor-pointer text-sm">
                          Inspect sources and observable dialogue
                        </summary>
                        <div className="mt-3 space-y-3">
                          {task.context.snapshot.chunks.map((c) => (
                            <article
                              key={c.id}
                              className="rounded-lg bg-muted p-3"
                            >
                              <p className="text-xs font-medium">
                                {
                                  task.context.snapshot.documents.find(
                                    (d) => d.id === c.documentId,
                                  )?.name
                                }{' '}
                                ·{' '}
                                {
                                  task.context.snapshot.documents.find(
                                    (d) => d.id === c.documentId,
                                  )?.visibility
                                }
                              </p>
                              <p className="mt-2 whitespace-pre-wrap text-sm leading-6">
                                {c.text}
                              </p>
                            </article>
                          ))}
                          {task.context.snapshot.dialoguePrefix.map((t) => (
                            <p key={t.index} className="text-sm">
                              Turn {t.index} · {t.role}: {t.text}
                            </p>
                          ))}
                        </div>
                      </details>
                    </section>
                    <div className="grid gap-4 md:grid-cols-2">
                      {(['A', 'B'] as const).map((key) => (
                        <section
                          key={key}
                          className={`rounded-xl border bg-card p-5 ${choice === key ? 'border-primary ring-1 ring-primary' : ''}`}
                        >
                          <div className="mb-4 flex items-center justify-between">
                            <h2 className="font-semibold">Candidate {key}</h2>
                            <button
                              className={button}
                              aria-pressed={choice === key}
                              onClick={() => setChoice(key)}
                            >
                              Choose {key}
                            </button>
                          </div>
                          <Candidate candidate={task.candidates[key]} />
                        </section>
                      ))}
                    </div>
                    <section className="space-y-4 rounded-xl border bg-card p-5">
                      <div className="flex flex-wrap gap-2">
                        {(['TIE', 'NEITHER', 'CUSTOM'] as const).map(
                          (value) => (
                            <button
                              key={value}
                              className={`${button} ${choice === value ? 'border-primary text-primary' : ''}`}
                              aria-pressed={choice === value}
                              onClick={() => setChoice(value)}
                            >
                              {value === 'CUSTOM'
                                ? 'Write Candidate C'
                                : value === 'TIE'
                                  ? 'Tie'
                                  : 'Neither'}
                            </button>
                          ),
                        )}
                      </div>
                      {choice === 'CUSTOM' && (
                        <label className="block space-y-2 text-sm">
                          <span>Candidate C · structured correction</span>
                          <textarea
                            aria-label="Candidate C JSON"
                            className={`${control} min-h-64 w-full font-mono text-xs`}
                            value={custom}
                            onChange={(e) => setCustom(e.target.value)}
                          />
                          <span className="block text-xs text-muted-foreground">
                            Candidate C is saved as a mapping and produces C
                            &gt; A and C &gt; B memory examples.
                          </span>
                        </label>
                      )}
                      <fieldset>
                        <legend className="mb-2 text-sm font-medium">
                          Reason tags
                        </legend>
                        <div className="flex flex-wrap gap-3">
                          {tags.map((tag) => (
                            <label
                              key={tag}
                              className="flex items-center gap-1.5 text-xs"
                            >
                              <input
                                type="checkbox"
                                checked={reasons.includes(tag)}
                                onChange={(e) =>
                                  setReasons(
                                    e.target.checked
                                      ? [...reasons, tag]
                                      : reasons.filter((r) => r !== tag),
                                  )
                                }
                              />
                              {tag.replaceAll('_', ' ')}
                            </label>
                          ))}
                        </div>
                      </fieldset>
                      <div className="grid gap-3 md:grid-cols-2">
                        <label className="space-y-1 text-sm">
                          <span className="block">Annotator ID</span>
                          <input
                            className={`${control} w-full`}
                            value={annotator}
                            onChange={(e) => setAnnotator(e.target.value)}
                          />
                        </label>
                        <label className="space-y-1 text-sm">
                          <span className="block">Note (optional)</span>
                          <input
                            className={`${control} w-full`}
                            maxLength={1000}
                            value={note}
                            onChange={(e) => setNote(e.target.value)}
                          />
                        </label>
                      </div>
                      <label className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={validated}
                          onChange={(e) => setValidated(e.target.checked)}
                        />
                        Human audit: ACCEPT · validate this annotation for
                        memory
                      </label>
                      <button
                        className={`${button} border-primary bg-primary text-primary-foreground hover:bg-primary/90`}
                        disabled={Boolean(busy) || !choice || !annotator.trim()}
                        onClick={() => void act('Saving annotation…', save)}
                      >
                        Save and next
                      </button>
                    </section>
                  </>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-2 text-sm">
                    Evaluation case
                    <select
                      className={control}
                      aria-label="Evaluation case"
                      value={evaluationCase}
                      onChange={(e) => setEvaluationCase(e.target.value)}
                    >
                      {cases
                        .filter((c) => c.split === 'sandbox_dev')
                        .map((c) => (
                          <option key={c.caseId}>{c.caseId}</option>
                        ))}
                    </select>
                  </label>
                  {(engine === 'mock' ? ['good', 'flawed'] : ['good']).map(
                    (variant) => (
                      <button
                        key={variant}
                        className={button}
                        disabled={Boolean(busy) || !cases.length}
                        onClick={() =>
                          void act(
                            'Building reference, then evaluating Assistant…',
                            async () =>
                              setRun(
                                await api({
                                  action: 'run',
                                  caseId: evaluationCase,
                                  engine,
                                  variant,
                                  config: configuration(),
                                }),
                              ),
                          )
                        }
                      >
                        {engine === 'mock'
                          ? `Run ${variant} fixture`
                          : 'Run evaluation'}
                      </button>
                    ),
                  )}
                  <button
                    className={button}
                    disabled={Boolean(busy) || !cases.length}
                    onClick={() =>
                      void act('Building preference memory…', async () =>
                        setMemory(
                          await api({
                            action: 'memory',
                            config: configuration(),
                          }),
                        ),
                      )
                    }
                  >
                    Build preference memory
                  </button>
                  <button
                    className={button}
                    disabled={Boolean(busy) || !cases.length}
                    onClick={() =>
                      void act('Measuring Critic agreement…', async () =>
                        setCalibration(
                          await api({
                            action: 'calibrate',
                            engine,
                            config: configuration(),
                          }),
                        ),
                      )
                    }
                  >
                    Calibrate Critic
                  </button>
                </div>
                {memory !== null && (
                  <details className="rounded-xl border bg-card p-4">
                    <summary className="cursor-pointer text-sm">
                      Preference memory · inspect export
                    </summary>
                    <pre
                      className="mt-3 max-h-80 overflow-auto whitespace-pre-wrap break-words text-xs"
                      aria-label="Preference memory summary"
                    >
                      {JSON.stringify(memory, null, 2)}
                    </pre>
                  </details>
                )}
                {calibration !== null && (
                  <details className="rounded-xl border bg-card p-4">
                    <summary className="cursor-pointer text-sm">
                      Critic calibration · inspect agreement
                    </summary>
                    <pre
                      className="mt-3 max-h-80 overflow-auto whitespace-pre-wrap break-words text-xs"
                      aria-label="Critic calibration"
                    >
                      {JSON.stringify(calibration, null, 2)}
                    </pre>
                  </details>
                )}
                {run && (
                  <>
                    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                      {Object.entries(run.feedback.scores).map(
                        ([key, value]) => (
                          <div
                            key={key}
                            className="rounded-xl border bg-card p-4"
                          >
                            <p className="text-xs uppercase text-muted-foreground">
                              {key}
                            </p>
                            <p className="mt-2 text-2xl font-semibold">
                              {value.toFixed(3)}
                            </p>
                          </div>
                        ),
                      )}
                    </div>
                    <div className="grid gap-4 lg:grid-cols-2">
                      <Agenda
                        items={projectAgenda(run.report.assistant.graph)}
                      />
                      <section className="rounded-xl border bg-card p-5">
                        <h2 className="font-semibold">Optimizer feedback</h2>
                        <p className="mt-1 text-xs text-muted-foreground">
                          Aggregate scores and fixed diagnostic tags only.
                        </p>
                        <pre className="mt-4 overflow-auto whitespace-pre-wrap text-xs leading-5">
                          {JSON.stringify(run.feedback, null, 2)}
                        </pre>
                      </section>
                    </div>
                    <details className="rounded-xl border bg-card p-4">
                      <summary className="cursor-pointer text-sm">
                        Researcher-only diagnostics and run manifest
                      </summary>
                      <button className={`${button} mt-4`} onClick={download}>
                        Download internal report
                      </button>
                      <pre className="mt-4 max-h-96 overflow-auto whitespace-pre-wrap text-xs">
                        {JSON.stringify(
                          {
                            manifest: run.manifest,
                            failures: run.report.failures,
                          },
                          null,
                          2,
                        )}
                      </pre>
                    </details>
                  </>
                )}
              </div>
            )}
          </>
        )}
        {busy && (
          <output className="block rounded-lg border bg-card p-3 text-sm">
            {busy}
            {engine === 'real' ? ' Waiting for LLM.' : ''}
          </output>
        )}
        {notice && (
          <p
            role={error ? 'alert' : 'status'}
            className={`rounded-lg border p-3 text-sm ${error ? 'border-destructive text-destructive' : 'bg-card'}`}
          >
            {notice}
          </p>
        )}
      </div>
    </main>
  );
}
