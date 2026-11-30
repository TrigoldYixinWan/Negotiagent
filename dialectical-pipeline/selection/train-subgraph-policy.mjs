import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { runCli } from '../cli.mjs';
import { trainSubgraphPolicy } from './subgraph-selector.mjs';

export async function main() {
  const { values } = parseArgs({
    options: {
      input: { type: 'string' },
      output: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const usage =
    'Usage: node dialectical-pipeline/selection/train-subgraph-policy.mjs --input FILE --output FILE';
  if (values.help) {
    console.log(usage);
    return;
  }
  if (!values.input || !values.output) throw new Error(usage);

  const { episodes, familySplits, config, rewards } = JSON.parse(
    await readFile(values.input, 'utf8'),
  );
  if (
    !Array.isArray(episodes) ||
    !familySplits ||
    !Array.isArray(rewards) ||
    !rewards.length
  )
    throw new Error(
      'Provide training episodes and independently frozen terminal rewards.',
    );
  const trainingIds = new Set(
    episodes
      .filter(
        ({ familyId }) =>
          Object.hasOwn(familySplits, familyId) &&
          familySplits[familyId] === 'train',
      )
      .map(({ snapshotId }) => snapshotId),
  );
  const rewardByCase = new Map();
  for (const row of rewards) {
    if (
      !trainingIds.has(row.snapshotId) ||
      !Array.isArray(row.bundleIds) ||
      !row.bundleIds.every((id) => typeof id === 'string') ||
      new Set(row.bundleIds).size !== row.bundleIds.length ||
      !Number.isFinite(row.reward)
    )
      throw new Error(
        'Reward rows require a train-split snapshot, unique bundle IDs, and a finite scalar.',
      );
    const key = JSON.stringify([row.snapshotId, row.bundleIds]);
    if (rewardByCase.has(key))
      throw new Error('Duplicate terminal reward row.');
    rewardByCase.set(key, row.reward);
  }
  const evaluate = ({ snapshotId, bundleIds }) => {
    const key = JSON.stringify([snapshotId, bundleIds]);
    if (!rewardByCase.has(key))
      throw new Error('The training sample has no frozen reward row.');
    return rewardByCase.get(key);
  };
  const artifact = await trainSubgraphPolicy(episodes, {
    ...config,
    familySplits,
    evaluate,
  });
  await writeFile(
    values.output,
    `${JSON.stringify(artifact, null, 2)}\n`,
    'utf8',
  );
}

await runCli(import.meta.url, main);
