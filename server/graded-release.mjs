import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readManifest } from '../public/graded/release.mjs';

const root = process.env.ACCORD_GRAPH_ROOT || fileURLToPath(new URL('../semantic-graph-pipeline/exports/shared_negotiation_graph_v3/', import.meta.url));
const reader = { text: file => readFile(join(root, file), 'utf8') };

export async function releaseRequest(params) {
  if (params.get('op') === 'manifest') return readManifest(reader);
  throw new Error('Unknown graph operation.');
}
