import { runCli } from '../dialectical-pipeline/cli.mjs';
import { main } from '../dialectical-pipeline/graph/audit-dialectical-graph.mjs';

export * from '../dialectical-pipeline/graph/audit-dialectical-graph.mjs';

await runCli(import.meta.url, main);
