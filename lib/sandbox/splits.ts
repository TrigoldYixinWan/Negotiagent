import { parseSnapshot } from '../negotiation-graph';
import {
  SPLITS,
  type DatasetEntry,
  type DatasetSplitManifest,
  type EvaluationMode,
  type StoredCase,
} from './types';

export function validateDatasetSplits(manifest: DatasetSplitManifest) {
  if (!manifest.version || !manifest.entries.length)
    throw new Error('A versioned, nonempty split manifest is required.');
  const seen = new Map<string, string>();
  const ids = new Set<string>();
  for (const entry of manifest.entries) {
    if (
      !SPLITS.includes(entry.split) ||
      !entry.caseId ||
      !entry.scenarioId ||
      !entry.sessionId
    )
      throw new Error('Invalid dataset entry.');
    if (ids.has(entry.caseId))
      throw new Error('Duplicate case in split manifest.');
    ids.add(entry.caseId);
    for (const key of [
      `scenario:${entry.scenarioId}`,
      `session:${entry.sessionId}`,
    ]) {
      if (seen.has(key) && seen.get(key) !== entry.split)
        throw new Error(`Dataset split leakage detected for ${key}.`);
      seen.set(key, entry.split);
    }
  }
}
export function assertSplitAccess(
  entry: Pick<DatasetEntry, 'split'>,
  mode: EvaluationMode,
) {
  if (mode !== 'development' && mode !== 'final-evaluation')
    throw new Error('Explicit evaluation mode is required.');
  if (entry.split === 'final_test' && mode !== 'final-evaluation')
    throw new Error('final_test requires explicit final-evaluation mode.');
}
export function assertCaseMembership(
  stored: StoredCase,
  manifest: DatasetSplitManifest,
  mode: EvaluationMode,
) {
  validateDatasetSplits(manifest);
  assertSplitAccess(stored, mode);
  const snapshot = parseSnapshot(stored.snapshot);
  const entry = manifest.entries.find(
    (item) => item.caseId === snapshot.caseId,
  );
  if (
    !entry ||
    entry.split !== stored.split ||
    entry.scenarioId !== snapshot.scenarioId ||
    entry.sessionId !== snapshot.sessionId
  )
    throw new Error('Case does not match the registered dataset split.');
  return snapshot;
}
