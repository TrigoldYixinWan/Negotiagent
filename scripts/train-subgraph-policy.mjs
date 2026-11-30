import { runCli } from '../dialectical-pipeline/cli.mjs';
import { main } from '../dialectical-pipeline/selection/train-subgraph-policy.mjs';

export * from '../dialectical-pipeline/selection/train-subgraph-policy.mjs';

await runCli(import.meta.url, main);
