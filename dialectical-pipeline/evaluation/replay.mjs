import { runCli } from '../cli.mjs';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { scorePreparationSet } from './negotiation-prep-replay.mjs';

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

export async function main() {
  const { values } = parseArgs({
    options: {
      prep: { type: 'string' },
      gold: { type: 'string' },
      runs: { type: 'string' },
      fixture: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(
      'Usage: node --import tsx dialectical-pipeline/evaluation/replay.mjs --prep PREP_CACHE --gold PRIVATE_GOLD --runs TRAJECTORIES',
    );
    console.log(
      '       node --import tsx dialectical-pipeline/evaluation/replay.mjs --fixture SYNTHETIC_FIXTURE',
    );
    return;
  }
  if (
    values.fixture
      ? values.prep || values.gold || values.runs
      : !values.prep || !values.gold || !values.runs
  ) {
    throw new Error(
      'Provide a synthetic fixture or separate preparation, gold and trajectories files.',
    );
  }
  let prep, gold, runs;
  if (values.fixture) {
    ({ prep, gold, runs } = await readJson(values.fixture));
  } else {
    [prep, gold, { runs }] = await Promise.all(
      [values.prep, values.gold, values.runs].map(readJson),
    );
  }
  if (
    !Array.isArray(runs) ||
    !runs.length ||
    runs.some(
      (run) =>
        typeof run?.id !== 'string' ||
        !run.id ||
        !Array.isArray(run.bundleIds) ||
        run.bundleIds.some((id) => typeof id !== 'string' || !id),
    ) ||
    new Set(runs.map(({ id }) => id)).size !== runs.length
  ) {
    throw new Error(
      'Trajectories must contain distinct IDs and ordered bundle ID arrays.',
    );
  }
  const empty = scorePreparationSet(prep, gold, []);
  const reports = runs.map(({ id, bundleIds }) => {
    let previous = empty;
    const steps = bundleIds.map((bundleId, index) => {
      const current = scorePreparationSet(
        prep,
        gold,
        bundleIds.slice(0, index + 1),
      );
      const f1 = current.relevance?.f1;
      const prior = previous.relevance?.f1;
      const step = {
        select: bundleId,
        costs: current.costs,
        issueF1: f1 ?? null,
        deltaIssueF1: f1 == null || prior == null ? null : f1 - prior,
      };
      previous = current;
      return step;
    });
    return { id, steps, stop: previous };
  });
  console.log(
    JSON.stringify(
      { caseId: prep.caseId, snapshotId: prep.snapshotId, runs: reports },
      null,
      2,
    ),
  );
}

await runCli(import.meta.url, main);
