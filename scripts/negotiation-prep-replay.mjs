import { runCli } from '../dialectical-pipeline/cli.mjs';
import { main } from '../dialectical-pipeline/evaluation/replay.mjs';

export * from '../dialectical-pipeline/evaluation/replay.mjs';

await runCli(import.meta.url, main);
