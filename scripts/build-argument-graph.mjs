import { runCli } from '../dialectical-pipeline/cli.mjs';
import { main } from '../dialectical-pipeline/graph/build-argument-graph.mjs';

export * from '../dialectical-pipeline/graph/build-argument-graph.mjs';

await runCli(import.meta.url, main);
