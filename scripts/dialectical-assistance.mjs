import { runCli } from '../dialectical-pipeline/cli.mjs';
import { main } from '../dialectical-pipeline/run.mjs';

export * from '../dialectical-pipeline/run.mjs';

await runCli(import.meta.url, main);
