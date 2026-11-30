import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function runCli(url, main) {
  if (!process.argv[1] || pathToFileURL(resolve(process.argv[1])).href !== url)
    return;

  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
