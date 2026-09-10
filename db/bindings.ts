import { env } from 'cloudflare:workers';

export function getBindings() {
  if (!env.DB || !env.FILES) {
    throw new Error('The document storage service is not connected.');
  }
  return { db: env.DB, files: env.FILES, runtime: env };
}
