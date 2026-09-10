import { env } from 'cloudflare:workers';

export function getBindings() {
  if (!env.DB || !env.FILES) {
    throw new Error('资料存储服务尚未连接。');
  }
  return { db: env.DB, files: env.FILES, runtime: env };
}
