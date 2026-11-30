import { runCli } from '../dialectical-pipeline/cli.mjs';
import { main } from '../dialectical-pipeline/graph/semantic-link-refine-targets.mjs';

export * from '../dialectical-pipeline/graph/semantic-link-refine-targets.mjs';

await runCli(import.meta.url, main);
