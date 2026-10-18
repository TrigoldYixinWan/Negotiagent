import { canonicalJson, parseSnapshot } from '../negotiation-graph';
import type { AssistantSkill } from '../assistant-skill';
import { validateSkillRevision } from './skills';
import type { ModelCache } from './model';
import { verifyReferenceIntegrity } from './reference';
import {
  assertCaseMembership,
  assertSplitAccess,
  validateDatasetSplits,
} from './splits';
import type {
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

export interface ResearchStore {
  registerCases(
    cases: StoredCase[],
    manifest: DatasetSplitManifest,
    mode?: EvaluationMode,
  ): Promise<void>;
  loadCase(caseId: string, mode: EvaluationMode): Promise<StoredCase>;
  getDataset(): Promise<DatasetSplitManifest>;
  putTask(task: PreferenceTask): Promise<void>;
  getTask(id: string): Promise<PreferenceTask | null>;
  listPreferences(): Promise<PreferenceRecord[]>;
  putPreference(record: PreferenceRecord): Promise<void>;
  putMemory(memory: PreferenceMemory): Promise<void>;
  putReference(reference: ReferenceGraph): Promise<void>;
  getReference(id: string): Promise<ReferenceGraph | null>;
  putRun(run: ExperimentRun): Promise<void>;
  getRun(id: string, mode?: EvaluationMode): Promise<ExperimentRun | null>;
  listRuns(): Promise<ExperimentRunManifest[]>;
  putSkill(skill: AssistantSkill): Promise<void>;
  getSkill(id: string): Promise<AssistantSkill | null>;
  listSkills(): Promise<AssistantSkill[]>;
  putCalibration(calibration: CriticCalibration): Promise<void>;
  listCalibrations(): Promise<CriticCalibration[]>;
  putReferenceAudit(audit: ReferenceAuditRecord): Promise<void>;
  listReferenceAudits(): Promise<ReferenceAuditRecord[]>;
  cache: ModelCache;
}

export class MemoryResearchStore implements ResearchStore {
  private cases = new Map<string, StoredCase>();
  private tasks = new Map<string, PreferenceTask>();
  private records = new Map<string, PreferenceRecord>();
  private memories = new Map<string, PreferenceMemory>();
  private references = new Map<string, ReferenceGraph>();
  private runs = new Map<string, ExperimentRun>();
  private skills = new Map<string, AssistantSkill>();
  private calibrations = new Map<string, CriticCalibration>();
  private audits = new Map<string, ReferenceAuditRecord>();
  private manifest: DatasetSplitManifest = { version: 'empty', entries: [] };
  readonly operations: string[] = [];
  private cached = new Map<string, unknown>();
  readonly cache: ModelCache = {
    get: async (key) => structuredClone(this.cached.get(key)),
    put: async (key, value) => {
      this.cached.set(key, structuredClone(value));
    },
  };
  async registerCases(
    cases: StoredCase[],
    manifest: DatasetSplitManifest,
    mode: EvaluationMode = 'development',
  ) {
    validateDatasetSplits(manifest);
    const merged = {
      version: manifest.version,
      entries: [
        ...this.manifest.entries.filter(
          (e) => !manifest.entries.some((n) => n.caseId === e.caseId),
        ),
        ...manifest.entries,
      ],
    };
    validateDatasetSplits(merged);
    for (const c of cases) {
      assertSplitAccess(c, mode);
      assertCaseMembership(c, manifest, mode);
      const prior = this.cases.get(c.snapshot.caseId);
      if (prior && canonicalJson(prior) !== canonicalJson(c))
        throw new Error(
          'Case snapshots are immutable; create a new case version.',
        );
    }
    for (const c of cases)
      this.cases.set(c.snapshot.caseId, structuredClone(c));
    this.manifest = structuredClone(merged);
  }
  async loadCase(id: string, mode: EvaluationMode) {
    const value = this.cases.get(id);
    if (!value) throw new Error('Sandbox case not found.');
    assertSplitAccess(value, mode);
    // Future archive is intentionally excluded even from the evaluation orchestration path.
    return {
      snapshot: parseSnapshot(value.snapshot),
      split: value.split,
      futureTurns: [],
    };
  }
  async getDataset() {
    return structuredClone(this.manifest);
  }
  async putTask(task: PreferenceTask) {
    if (this.tasks.has(task.id))
      throw new Error('Preference task already exists.');
    this.tasks.set(task.id, structuredClone(task));
  }
  async getTask(id: string) {
    return structuredClone(this.tasks.get(id) || null);
  }
  async listPreferences() {
    return structuredClone([...this.records.values()]);
  }
  async putPreference(record: PreferenceRecord) {
    if (
      this.records.has(record.id) ||
      [...this.records.values()].some((r) => r.task.id === record.task.id)
    )
      throw new Error('Task already annotated.');
    this.records.set(record.id, structuredClone(record));
  }
  async putMemory(memory: PreferenceMemory) {
    this.memories.set(memory.version, structuredClone(memory));
  }
  async putReference(reference: ReferenceGraph) {
    await verifyReferenceIntegrity(reference);
    const prior = this.references.get(reference.id);
    if (prior && canonicalJson(prior) !== canonicalJson(reference))
      throw new Error('Reference is immutable.');
    this.references.set(reference.id, structuredClone(reference));
    this.operations.push('reference_persisted');
  }
  async getReference(id: string) {
    return structuredClone(this.references.get(id) || null);
  }
  async putRun(run: ExperimentRun) {
    if (!this.references.has(run.manifest.referenceVersion))
      throw new Error('Persist the reference before evaluation.');
    if (this.runs.has(run.manifest.runId))
      throw new Error('Run already exists.');
    this.runs.set(run.manifest.runId, structuredClone(run));
    this.operations.push('run_persisted');
  }
  async getRun(id: string, mode: EvaluationMode = 'development') {
    const run = this.runs.get(id);
    if (run) {
      const entry = this.cases.get(run.manifest.caseId);
      if (!entry) throw new Error('Run case not found.');
      assertSplitAccess(entry, mode);
    }
    return structuredClone(run || null);
  }
  async listRuns() {
    return structuredClone(
      [...this.runs.values()]
        .filter(
          (r) => this.cases.get(r.manifest.caseId)?.split === 'sandbox_dev',
        )
        .map((r) => r.manifest)
        .sort((a, b) => b.timestamp.localeCompare(a.timestamp)),
    );
  }
  async putSkill(skill: AssistantSkill) {
    await validateSkillRevision(this, skill);
    const prior = this.skills.get(skill.id);
    if (prior && canonicalJson(prior) !== canonicalJson(skill))
      throw new Error('Skill versions are immutable.');
    this.skills.set(skill.id, structuredClone(skill));
  }
  async getSkill(id: string) {
    return structuredClone(this.skills.get(id) ?? null);
  }
  async listSkills() {
    return structuredClone([...this.skills.values()]);
  }
  async putCalibration(calibration: CriticCalibration) {
    const prior = this.calibrations.get(calibration.id);
    if (prior && canonicalJson(prior) !== canonicalJson(calibration))
      throw new Error('Calibrations are immutable.');
    this.calibrations.set(calibration.id, structuredClone(calibration));
  }
  async listCalibrations() {
    return structuredClone(
      [...this.calibrations.values()].sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt),
      ),
    );
  }
  async putReferenceAudit(audit: ReferenceAuditRecord) {
    if (this.audits.has(audit.id))
      throw new Error('Reference audits are append-only.');
    const run = await this.getRun(audit.runId);
    if (!run || run.manifest.referenceVersion !== audit.referenceId)
      throw new Error('Audit reference does not belong to the run.');
    this.audits.set(audit.id, structuredClone(audit));
  }
  async listReferenceAudits() {
    return structuredClone([...this.audits.values()]);
  }
}
