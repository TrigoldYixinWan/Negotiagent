import { runCli } from '../dialectical-pipeline/cli.mjs';
import { main } from '../dialectical-pipeline/evaluation/semantic-link-experiment.mjs';

export * from '../dialectical-pipeline/evaluation/semantic-link-experiment.mjs';

await runCli(import.meta.url, main);
