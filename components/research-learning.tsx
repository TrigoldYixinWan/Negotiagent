'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  SKILL_STAGES,
  type AssistantSkill,
  type SkillInstructions,
} from '@/lib/assistant-skill';
import type {
  CriticCalibration,
  DatasetEntry,
  ExperimentRun,
  ExperimentRunManifest,
  HumanAudit,
  ReferenceAuditRecord,
} from '@/lib/sandbox/types';
import { GraphBrowser } from '@/components/session/graph-browser';

const input = 'w-full rounded-lg border bg-background px-3 py-2 text-sm';
const button =
  'rounded-lg border bg-card px-3 py-2 text-sm font-medium hover:bg-muted disabled:opacity-50';
const pct = (value: number | null) =>
  value === null ? 'No comparisons' : `${(value * 100).toFixed(1)}%`;
type State = {
  skills: AssistantSkill[];
  calibrations: CriticCalibration[];
  runs: ExperimentRunManifest[];
  cases: DatasetEntry[];
  referenceAudits: ReferenceAuditRecord[];
};

export function ResearchLearning({
  api,
  engine,
  configuration,
  onDatasetChange,
}: {
  api: (body?: unknown) => Promise<unknown>;
  engine: string;
  configuration: () => unknown;
  onDatasetChange: () => Promise<void>;
}) {
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState(true),
    [error, setError] = useState(''),
    [message, setMessage] = useState('');
  const [skillId, setSkillId] = useState(''),
    [caseId, setCaseId] = useState('');
  const [name, setName] = useState(''),
    [author, setAuthor] = useState(''),
    [rationale, setRationale] = useState('');
  const [rules, setRules] = useState<SkillInstructions>({
    D2T: '',
    T2A: '',
    A2E: '',
  });
  const [baseline, setBaseline] = useState<ExperimentRun | null>(null),
    [result, setResult] = useState<ExperimentRun | null>(null);
  const [calibration, setCalibration] = useState<CriticCalibration | null>(
    null,
  );
  const [auditDecision, setAuditDecision] = useState<HumanAudit>('ACCEPT'),
    [auditNote, setAuditNote] = useState(''),
    [reviewer, setReviewer] = useState('');
  const receiveState = useCallback((data: State) => {
    setState(data);
    setCalibration(
      (previous) =>
        data.calibrations.find((item) => item.id === previous?.id) ??
        data.calibrations[0] ??
        null,
    );
    setCaseId((id) =>
      data.cases.some((c) => c.caseId === id && c.split === 'sandbox_dev')
        ? id
        : (data.cases.find((c) => c.split === 'sandbox_dev')?.caseId ?? ''),
    );
    setSkillId((id) =>
      data.skills.some((s) => s.id === id) ? id : (data.skills[0]?.id ?? ''),
    );
  }, []);
  async function refresh() {
    receiveState((await api()) as State);
  }
  async function act(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Research operation failed.');
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    let active = true;
    void api()
      .then((value) => {
        if (!active) return;
        const data = value as State;
        receiveState(data);
        if (data.skills[0]) setRules({ ...data.skills[0].instructions });
      })
      .catch((e: unknown) => {
        if (active)
          setError(
            e instanceof Error ? e.message : 'Research operation failed.',
          );
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [api, receiveState]);
  const selected = state?.skills.find((s) => s.id === skillId);
  async function evaluate(compare: boolean) {
    const run = (await api({
      action: 'run',
      caseId,
      engine,
      skillId,
      config: configuration(),
      ...(compare && baseline
        ? { baselineRunId: baseline.manifest.runId }
        : {}),
    })) as ExperimentRun;
    if (compare) setResult(run);
    else {
      setBaseline(run);
      setResult(null);
    }
    await refresh();
  }
  return (
    <div className="space-y-5">
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <section
          aria-label="Critic learning loop"
          className="space-y-4 rounded-2xl border-2 border-blue-300 bg-card p-5"
        >
          <div>
            <p className="text-xs font-semibold text-blue-700">
              LOOP 1 · CRITIC
            </p>
            <h2 className="mt-1 text-lg font-semibold">
              Learn the human evaluation standard
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Human comparisons → preference memory → held-out validation. Model
              weights stay fixed.
            </p>
          </div>
          <p className="text-sm">
            Use the Human feedback tab to label training and validation cases.
            Validation compares the same pairs with and without retrieved
            training examples.
          </p>
          <button
            className={button}
            disabled={busy}
            onClick={() =>
              void act(async () => {
                const saved = (await api({
                  action: 'calibrate',
                  engine,
                  config: configuration(),
                })) as CriticCalibration;
                await refresh();
                setCalibration(saved);
                setMessage(
                  'Calibration saved with its memory and configuration versions.',
                );
              })
            }
          >
            Build memory and validate Critic
          </button>
          {calibration && (
            <>
              <label className="block space-y-1 text-sm">
                <span>Saved calibration</span>
                <select
                  className={input}
                  value={calibration.id}
                  disabled={busy}
                  onChange={(e) =>
                    setCalibration(
                      state?.calibrations.find(
                        (item) => item.id === e.target.value,
                      ) ?? null,
                    )
                  }
                >
                  {state?.calibrations.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.createdAt} · {item.modelIdentifier}
                    </option>
                  ))}
                </select>
              </label>
              <p className="break-all text-xs text-muted-foreground">
                Measured model: {calibration.modelIdentifier}
                <br />
                Memory: {calibration.memoryVersion}
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-lg bg-muted p-3">
                  <p className="text-xs">Without examples</p>
                  <p className="mt-1 text-xl font-semibold">
                    {pct(calibration.baselineAgreement)}
                  </p>
                </div>
                <div className="rounded-lg bg-muted p-3">
                  <p className="text-xs">With human preferences</p>
                  <p className="mt-1 text-xl font-semibold">
                    {pct(calibration.agreement)}
                  </p>
                </div>
              </div>
              <table className="w-full text-left text-sm">
                <thead>
                  <tr>
                    <th>Stage</th>
                    <th>Pairs</th>
                    <th>Baseline</th>
                    <th>Conditioned</th>
                  </tr>
                </thead>
                <tbody>
                  {SKILL_STAGES.map((stage) => (
                    <tr key={stage} className="border-t">
                      <td className="py-2">{stage}</td>
                      <td>{calibration.byStage[stage].count}</td>
                      <td>
                        {pct(calibration.byStage[stage].baselineAgreement)}
                      </td>
                      <td>{pct(calibration.byStage[stage].agreement)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-xs text-muted-foreground">
                {calibration.excluded} custom/neither labels excluded.{' '}
                {calibration.passed === null
                  ? 'Acceptance is not established; no threshold or no eligible comparisons.'
                  : calibration.passed
                    ? 'Meets the researcher-configured threshold.'
                    : 'Does not meet the configured threshold.'}
              </p>
              <details className="text-xs">
                <summary className="cursor-pointer">
                  Calibration provenance and predictions
                </summary>
                <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all">
                  {JSON.stringify(calibration, null, 2)}
                </pre>
              </details>
            </>
          )}
        </section>
        <section
          aria-label="Agent learning loop"
          className="space-y-4 rounded-2xl border-2 border-emerald-300 bg-card p-5"
        >
          <div>
            <p className="text-xs font-semibold text-emerald-700">
              LOOP 2 · AGENT
            </p>
            <h2 className="mt-1 text-lg font-semibold">
              Revise the preparation Skill
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Generate → evaluate → human revision → compare on the same frozen
              reference.
            </p>
          </div>
          <label className="block space-y-1 text-sm">
            <span>Active / parent Skill version</span>
            <select
              className={input}
              value={skillId}
              disabled={busy}
              onChange={(e) => {
                setSkillId(e.target.value);
                const s = state?.skills.find((v) => v.id === e.target.value);
                if (s) setRules({ ...s.instructions });
              }}
            >
              {state?.skills.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} · {s.id.slice(6, 14)}
                </option>
              ))}
            </select>
          </label>
          <details className="rounded-lg border p-3">
            <summary className="cursor-pointer text-sm font-medium">
              Human feedback · create a Skill revision
            </summary>
            <div className="mt-3 space-y-3">
              <p className="text-xs text-muted-foreground">
                Write general preparation rules. Hidden reference answers are
                never copied into this editor automatically.
              </p>
              {SKILL_STAGES.map((stage) => (
                <label key={stage} className="block space-y-1 text-sm">
                  <span>{stage} instructions</span>
                  <textarea
                    className={`${input} min-h-24`}
                    maxLength={6000}
                    value={rules[stage]}
                    onChange={(e) =>
                      setRules({ ...rules, [stage]: e.target.value })
                    }
                  />
                </label>
              ))}
              <label className="block text-sm">
                Version name
                <input
                  className={input}
                  maxLength={120}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label className="block text-sm">
                Author
                <input
                  className={input}
                  maxLength={120}
                  value={author}
                  onChange={(e) => setAuthor(e.target.value)}
                />
              </label>
              <label className="block text-sm">
                Why this change should help
                <textarea
                  className={input}
                  maxLength={2000}
                  value={rationale}
                  onChange={(e) => setRationale(e.target.value)}
                />
              </label>
              <button
                className={button}
                disabled={
                  busy ||
                  !selected ||
                  !name.trim() ||
                  !author.trim() ||
                  !rationale.trim()
                }
                onClick={() =>
                  void act(async () => {
                    const saved = (await api({
                      action: 'save_skill',
                      skill: {
                        name,
                        author,
                        rationale,
                        parentId: skillId,
                        instructions: rules,
                        sourceRunIds: baseline ? [baseline.manifest.runId] : [],
                      },
                    })) as { skill: AssistantSkill };
                    await refresh();
                    setSkillId(saved.skill.id);
                    setName('');
                    setRationale('');
                    setMessage(
                      'New immutable Skill version saved. Run a comparison before drawing conclusions.',
                    );
                  })
                }
              >
                Save new version
              </button>
            </div>
          </details>
          <label className="block space-y-1 text-sm">
            <span>Development case</span>
            <select
              className={input}
              value={caseId}
              disabled={busy}
              onChange={(e) => {
                setCaseId(e.target.value);
                setBaseline(null);
                setResult(null);
              }}
            >
              {state?.cases
                .filter((c) => c.split === 'sandbox_dev')
                .map((c) => (
                  <option key={c.caseId}>{c.caseId}</option>
                ))}
            </select>
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              className={button}
              disabled={busy || !caseId || !skillId}
              onClick={() => void act(() => evaluate(false))}
            >
              Run baseline
            </button>
            <button
              className={button}
              disabled={
                busy ||
                !baseline ||
                !skillId ||
                baseline.manifest.assistantSkillVersion === skillId
              }
              onClick={() => void act(() => evaluate(true))}
            >
              Compare selected Skill
            </button>
          </div>
          <label className="block space-y-1 text-sm">
            <span>Or reopen a development run as baseline</span>
            <select
              className={input}
              disabled={busy}
              value={baseline?.manifest.runId ?? ''}
              onChange={(e) => {
                if (!e.target.value) {
                  setBaseline(null);
                  setResult(null);
                  return;
                }
                const id = e.target.value;
                void act(async () => {
                  setBaseline(
                    (await api({
                      action: 'read_run',
                      runId: id,
                    })) as ExperimentRun,
                  );
                  setResult(null);
                });
              }}
            >
              <option value="">Select a saved run</option>
              {state?.runs
                .filter((r) => r.caseId === caseId)
                .map((r) => (
                  <option key={r.runId} value={r.runId}>
                    {r.timestamp} · {r.runId.slice(0, 8)}
                  </option>
                ))}
            </select>
          </label>
          {baseline && (
            <p className="break-all text-xs text-muted-foreground">
              Reference pinned: {baseline.manifest.referenceVersion}
              <br />
              Memory pinned: {baseline.manifest.preferenceMemoryVersion}
            </p>
          )}
        </section>
      </div>
      {engine === 'mock' && (
        <p className="rounded-lg bg-muted p-3 text-sm">
          Mock mode checks the workflow only. Its fixed responses do not
          demonstrate learning or respond to Skill edits.
        </p>
      )}
      {baseline && (
        <section
          className="space-y-4 rounded-xl border bg-card p-5"
          aria-label="Skill comparison"
        >
          <h2 className="font-semibold">Development comparison</h2>
          <p className="break-all text-xs text-muted-foreground">
            Baseline Skill: {baseline.manifest.assistantSkillVersion}
            {result && (
              <>
                <br />
                Revision Skill: {result.manifest.assistantSkillVersion}
              </>
            )}
          </p>
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                <th>Metric</th>
                <th>Baseline</th>
                <th>Revision</th>
                <th>Change</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(baseline.feedback.scores).map(([key, value]) => {
                const next =
                  result?.feedback.scores[
                    key as keyof typeof baseline.feedback.scores
                  ];
                return (
                  <tr key={key} className="border-t">
                    <td className="py-2">{key}</td>
                    <td>{value.toFixed(3)}</td>
                    <td>{next?.toFixed(3) ?? '—'}</td>
                    <td>
                      {next === undefined
                        ? '—'
                        : `${next - value >= 0 ? '+' : ''}${(next - value).toFixed(3)}`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <details>
            <summary className="cursor-pointer text-sm">
              Sanitized feedback for the next revision
            </summary>
            <pre className="mt-2 overflow-auto whitespace-pre-wrap text-xs">
              {JSON.stringify((result ?? baseline).feedback, null, 2)}
            </pre>
          </details>
          <GraphBrowser
            graph={(result ?? baseline).report.assistant.graph}
            chunks={(result ?? baseline).report.snapshot.chunks}
          />
          <details className="rounded-lg border p-4">
            <summary className="cursor-pointer text-sm font-medium">
              Human audit · inspect the frozen Critic reference
            </summary>
            <div className="mt-4 space-y-3">
              <p className="text-xs text-muted-foreground">
                Audits are separate from scores and never rewrite the frozen
                reference. MINOR_EDIT / MAJOR_EDIT record that changes are
                needed, not that they have already been applied.
              </p>
              <GraphBrowser
                graph={baseline.report.reference.graph}
                chunks={baseline.report.snapshot.chunks}
              />
              <label className="block text-sm">
                Reference quality
                <select
                  className={input}
                  value={auditDecision}
                  onChange={(e) =>
                    setAuditDecision(e.target.value as HumanAudit)
                  }
                >
                  {(
                    ['ACCEPT', 'MINOR_EDIT', 'MAJOR_EDIT', 'REJECT'] as const
                  ).map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
              <label className="block text-sm">
                Reviewer
                <input
                  className={input}
                  maxLength={120}
                  value={reviewer}
                  onChange={(e) => setReviewer(e.target.value)}
                />
              </label>
              <label className="block text-sm">
                Audit explanation
                <textarea
                  className={input}
                  maxLength={2000}
                  value={auditNote}
                  onChange={(e) => setAuditNote(e.target.value)}
                />
              </label>
              <button
                className={button}
                disabled={busy || !reviewer.trim()}
                onClick={() =>
                  void act(async () => {
                    await api({
                      action: 'audit_reference',
                      runId: baseline.manifest.runId,
                      decision: auditDecision,
                      reviewer,
                      note: auditNote,
                    });
                    await refresh();
                    setMessage(
                      'Human reference audit saved separately from the immutable evaluation.',
                    );
                  })
                }
              >
                Record reference audit
              </button>
              {state?.referenceAudits
                .filter(
                  (a) => a.referenceId === baseline.manifest.referenceVersion,
                )
                .map((a) => (
                  <p key={a.id} className="text-xs">
                    {a.decision} · {a.reviewer} · {a.note}
                  </p>
                ))}
            </div>
          </details>
        </section>
      )}
      <details className="rounded-xl border bg-card p-4">
        <summary className="cursor-pointer text-sm">
          Import research cases
        </summary>
        <p className="my-3 text-xs text-muted-foreground">
          Upload a JSON object containing manifest and cases. Scenario/session
          isolation and immutable snapshots are checked before saving.
          Final-test import uses the separate explicit API mode.
        </p>
        <input
          aria-label="Import research cases"
          type="file"
          accept="application/json,.json"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file)
              void act(async () => {
                if (file.size > 2_000_000)
                  throw new Error('Case imports are limited to 2 MB.');
                const data = JSON.parse(await file.text());
                await api({
                  action: 'import',
                  manifest: data.manifest,
                  cases: data.cases,
                });
                await refresh();
                await onDatasetChange();
                setMessage('Research cases imported.');
              });
          }}
        />
      </details>
      {busy && (
        <output className="block text-sm">Running research step…</output>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {message && <output className="block text-sm">{message}</output>}
    </div>
  );
}
