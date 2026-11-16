import { open, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openRelease, readManifest } from '../public/graded/release.mjs';

const root =
  process.env.ACCORD_GRAPH_ROOT ||
  fileURLToPath(
    new URL(
      '../semantic-graph-pipeline/exports/shared_negotiation_graph_v3/',
      import.meta.url,
    ),
  );
const reader = {
  text: (file) => readFile(join(root, file), 'utf8'),
  async range(file, start, length) {
    const handle = await open(join(root, file), 'r');
    try {
      const bytes = Buffer.alloc(length);
      let read = 0;
      while (read < length) {
        const part = await handle.read(
          bytes,
          read,
          length - read,
          start + read,
        );
        if (!part.bytesRead) throw new Error('Truncated comparison record.');
        read += part.bytesRead;
      }
      return bytes.toString('utf8');
    } finally {
      await handle.close();
    }
  },
};
let loading;

export async function releaseRequest(params) {
  if (params.get('op') === 'manifest') return readManifest(reader);
  loading ??= openRelease(reader).catch((error) => {
    loading = undefined;
    throw error;
  });
  return (await loading)(params.get('op'), Object.fromEntries(params));
}
