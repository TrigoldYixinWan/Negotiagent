declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    FILES: R2Bucket;
    LLM_API_URL?: string;
    LLM_API_KEY?: string;
    LLM_MODEL?: string;
  }
}
