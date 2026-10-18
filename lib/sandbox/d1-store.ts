import { canonicalJson, parseSnapshot } from '../negotiation-graph';
import type { AssistantSkill } from '../assistant-skill';
import { validateSkillRevision } from './skills';
import { verifyReferenceIntegrity } from './reference';
import {
  assertCaseMembership,
  assertSplitAccess,
  validateDatasetSplits,
} from './splits';
import type { ModelCache } from './model';
import type { ResearchStore } from './store';
import type {
  DatasetEntry,
  DatasetSplitManifest,
  EvaluationMode,
  ExperimentRun,
  PreferenceMemory,
  PreferenceRecord,
  PreferenceTask,
  ReferenceGraph,
  StoredCase,
  CriticCalibration,
  ExperimentRunManifest,
  ReferenceAuditRecord,
} from './types';

// Only protected researcher routes may construct this capability. Task generation never receives it.
export class D1ResearchStore implements ResearchStore {
  readonly cache: ModelCache;
  constructor(private readonly db: D1Database) {
    this.cache = {
      get: async (key) =>
        (await this.getRecord<unknown>(`cache:${key}`)) ?? undefined,
      put: async (key, value) => {
        await this.db
          .prepare(
            'INSERT OR IGNORE INTO sandbox_records (id, kind, payload_json) VALUES (?, ?, ?)',
          )
          .bind(`cache:${key}`, 'cache', JSON.stringify(value))
          .run();
      },
    };
  }
  private async getRecord<T>(id: string): Promise<T | null> {
    const row = await this.db
      .prepare(
        'SELECT payload_json AS payload FROM sandbox_records WHERE id = ?',
      )
      .bind(id)
      .first<{ payload: string }>();
    return row ? (JSON.parse(row.payload) as T) : null;
  }
  private async putRecord(id: string, kind: string, value: unknown) {
    await this.db
      .prepare(
        'INSERT INTO sandbox_records (id, kind, payload_json) VALUES (?, ?, ?)',
      )
      .bind(id, kind, JSON.stringify(value))
      .run();
  }
  async getDataset(): Promise<DatasetSplitManifest> {
    const rows = await this.db
      .prepare(
        'SELECT id AS caseId, scenario_id AS scenarioId, session_id AS sessionId, split FROM sandbox_cases ORDER BY id',
      )
      .all<DatasetEntry>();
    // Version commits to the complete assignment, including untouched final_test metadata.
    const { contentHash } = await import('../negotiation-graph');
    return {
      version: `splits-${await contentHash(rows.results)}`,
      entries: rows.results,
    };
  }
  async registerCases(
    cases: StoredCase[],
    manifest: DatasetSplitManifest,
    mode: EvaluationMode = 'development',
  ) {
    validateDatasetSplits(manifest);
    const previous = await this.getDataset();
    const merged = {
      version: manifest.version,
      entries: [
        ...previous.entries.filter(
          (e) => !manifest.entries.some((n) => n.caseId === e.caseId),
        ),
        ...manifest.entries,
      ],
    };
    validateDatasetSplits(merged);
    const statements: D1PreparedStatement[] = [];
    for (const c of cases) {
      assertSplitAccess(c, mode);
      assertCaseMembership(c, manifest, mode);
      const existing = await this.db
        .prepare(
          'SELECT snapshot_json AS snapshot, split FROM sandbox_cases WHERE id = ?',
        )
        .bind(c.snapshot.caseId)
        .first<{ snapshot: string; split: string }>();
      if (existing) {
        const archive = await this.db
          .prepare(
            'SELECT payload_json AS payload FROM sandbox_future_dialogue WHERE case_id = ?',
          )
          .bind(c.snapshot.caseId)
          .first<{ payload: string }>();
        if (
          existing.split !== c.split ||
          canonicalJson(JSON.parse(existing.snapshot)) !==
            canonicalJson(c.snapshot) ||
          canonicalJson(JSON.parse(archive?.payload ?? '[]')) !==
            canonicalJson(c.futureTurns)
        )
          throw new Error('Case snapshots are immutable.');
        continue;
      }
      statements.push(
        this.db
          .prepare(
            'INSERT INTO sandbox_cases (id, scenario_id, session_id, split, snapshot_json) VALUES (?, ?, ?, ?, ?)',
          )
          .bind(
            c.snapshot.caseId,
            c.snapshot.scenarioId,
            c.snapshot.sessionId,
            c.split,
            JSON.stringify(c.snapshot),
          ),
      );
      statements.push(
        this.db
          .prepare(
            'INSERT INTO sandbox_future_dialogue (case_id, payload_json) VALUES (?, ?)',
          )
          .bind(c.snapshot.caseId, JSON.stringify(c.futureTurns)),
      );
    }
    if (statements.length) await this.db.batch(statements);
  }
  async loadCase(id: string, mode: EvaluationMode): Promise<StoredCase> {
    const entry = await this.db
      .prepare('SELECT split FROM sandbox_cases WHERE id = ?')
      .bind(id)
      .first<{ split: StoredCase['split'] }>();
    if (!entry) throw new Error('Sandbox case not found.');
    assertSplitAccess(entry, mode);
    const row = await this.db
      .prepare(
        'SELECT snapshot_json AS snapshot FROM sandbox_cases WHERE id = ?',
      )
      .bind(id)
      .first<{ snapshot: string }>();
    return {
      snapshot: parseSnapshot(JSON.parse(row!.snapshot)),
      split: entry.split,
      futureTurns: [],
    };
  }
  putTask(task: PreferenceTask) {
    return this.putRecord(`task:${task.id}`, 'task', task);
  }
  getTask(id: string) {
    return this.getRecord<PreferenceTask>(`task:${id}`);
  }
  async listPreferences() {
    const rows = await this.db
      .prepare(
        "SELECT payload_json AS payload FROM sandbox_records WHERE kind = 'preference' ORDER BY id",
      )
      .all<{ payload: string }>();
    return rows.results.map((r) => JSON.parse(r.payload) as PreferenceRecord);
  }
  putPreference(record: PreferenceRecord) {
    return this.putRecord(`preference:${record.task.id}`, 'preference', record);
  }
  async putMemory(memory: PreferenceMemory) {
    await this.db
      .prepare(
        'INSERT OR IGNORE INTO sandbox_records (id, kind, payload_json) VALUES (?, ?, ?)',
      )
      .bind(`memory:${memory.version}`, 'memory', JSON.stringify(memory))
      .run();
  }
  async putReference(reference: ReferenceGraph) {
    await verifyReferenceIntegrity(reference);
    await this.db
      .prepare(
        'INSERT OR IGNORE INTO sandbox_references (id, case_id, content_hash, payload_json) VALUES (?, ?, ?, ?)',
      )
      .bind(
        reference.id,
        reference.caseId,
        reference.contentHash,
        JSON.stringify(reference),
      )
      .run();
    const persisted = await this.getReference(reference.id);
    if (canonicalJson(persisted) !== canonicalJson(reference))
      throw new Error('Reference is immutable.');
  }
  async getReference(id: string) {
    const row = await this.db
      .prepare(
        'SELECT payload_json AS payload FROM sandbox_references WHERE id = ?',
      )
      .bind(id)
      .first<{ payload: string }>();
    return row ? (JSON.parse(row.payload) as ReferenceGraph) : null;
  }
  async putRun(run: ExperimentRun) {
    await this.db
      .prepare(
        'INSERT INTO sandbox_runs (id, reference_id, manifest_json, report_json, feedback_json) VALUES (?, ?, ?, ?, ?)',
      )
      .bind(
        run.manifest.runId,
        run.manifest.referenceVersion,
        JSON.stringify(run.manifest),
        JSON.stringify(run.report),
        JSON.stringify(run.feedback),
      )
      .run();
  }
  async getRun(
    id: string,
    mode: EvaluationMode = 'development',
  ): Promise<ExperimentRun | null> {
    const entry = await this.db
      .prepare(
        'SELECT c.split FROM sandbox_runs r JOIN sandbox_references g ON r.reference_id = g.id JOIN sandbox_cases c ON g.case_id = c.id WHERE r.id = ?',
      )
      .bind(id)
      .first<{ split: StoredCase['split'] }>();
    if (!entry) return null;
    assertSplitAccess(entry, mode);
    const row = await this.db
      .prepare(
        'SELECT manifest_json AS manifest, report_json AS report, feedback_json AS feedback FROM sandbox_runs WHERE id = ?',
      )
      .bind(id)
      .first<{ manifest: string; report: string; feedback: string }>();
    return row
      ? {
          manifest: JSON.parse(row.manifest),
          report: JSON.parse(row.report),
          feedback: JSON.parse(row.feedback),
        }
      : null;
  }
  async listRuns() {
    const rows = await this.db
      .prepare(
        "SELECT r.manifest_json AS payload FROM sandbox_runs r JOIN sandbox_references g ON r.reference_id = g.id JOIN sandbox_cases c ON g.case_id = c.id WHERE c.split = 'sandbox_dev'",
      )
      .all<{ payload: string }>();
    return rows.results
      .map((r) => JSON.parse(r.payload) as ExperimentRunManifest)
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }
  private async listRecords<T>(kind: string): Promise<T[]> {
    const rows = await this.db
      .prepare(
        'SELECT payload_json AS payload FROM sandbox_records WHERE kind = ? ORDER BY id',
      )
      .bind(kind)
      .all<{ payload: string }>();
    return rows.results.map((r) => JSON.parse(r.payload) as T);
  }
  private async putImmutableRecord(id: string, kind: string, value: unknown) {
    await this.db
      .prepare(
        'INSERT OR IGNORE INTO sandbox_records (id, kind, payload_json) VALUES (?, ?, ?)',
      )
      .bind(id, kind, JSON.stringify(value))
      .run();
    if (canonicalJson(await this.getRecord(id)) !== canonicalJson(value))
      throw new Error(`${kind} is immutable.`);
  }
  async putSkill(skill: AssistantSkill) {
    await validateSkillRevision(this, skill);
    await this.putImmutableRecord(`skill:${skill.id}`, 'skill', skill);
  }
  getSkill(id: string) {
    return this.getRecord<AssistantSkill>(`skill:${id}`);
  }
  listSkills() {
    return this.listRecords<AssistantSkill>('skill');
  }
  putCalibration(calibration: CriticCalibration) {
    return this.putImmutableRecord(
      `calibration:${calibration.id}`,
      'calibration',
      calibration,
    );
  }
  async listCalibrations() {
    return (await this.listRecords<CriticCalibration>('calibration')).sort(
      (a, b) => b.createdAt.localeCompare(a.createdAt),
    );
  }
  async putReferenceAudit(audit: ReferenceAuditRecord) {
    const run = await this.getRun(audit.runId);
    if (!run || run.manifest.referenceVersion !== audit.referenceId)
      throw new Error('Audit reference does not belong to the run.');
    await this.putRecord(
      `reference-audit:${audit.id}`,
      'reference-audit',
      audit,
    );
  }
  listReferenceAudits() {
    return this.listRecords<ReferenceAuditRecord>('reference-audit');
  }
}
