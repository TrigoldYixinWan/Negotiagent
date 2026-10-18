import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  cacheDir: 'node_modules/.vite-sandbox-demo',
  appType: 'custom',
  server: { middlewareMode: true, hmr: false },
});
try {
  const { runMockDemo } = await server.ssrLoadModule('/lib/sandbox/demo.ts');
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error('Mock demo cannot access the network.');
  };
  let result;
  try {
    result = await runMockDemo();
  } finally {
    globalThis.fetch = originalFetch;
  }
  const output = path.resolve('outputs/sandbox');
  await mkdir(output, { recursive: true });
  await writeFile(
    path.join(output, 'preference-memory.json'),
    JSON.stringify(result.memory, null, 2),
  );
  await writeFile(
    path.join(output, 'critic-calibration.json'),
    JSON.stringify(result.calibration, null, 2),
  );
  for (const run of result.runs) {
    await writeFile(
      path.join(output, `${run.manifest.runId}.internal.json`),
      JSON.stringify(run, null, 2),
    );
    await writeFile(
      path.join(output, `${run.manifest.runId}.optimizer.json`),
      JSON.stringify(run.feedback, null, 2),
    );
    console.log(
      `${run.manifest.runId}: ${JSON.stringify(run.feedback.scores)}`,
    );
  }
  console.log(`Research artifacts: ${output}`);
} finally {
  await server.close();
}
