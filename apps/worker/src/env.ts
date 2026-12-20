/** Worker bindings, plain vars (wrangler.jsonc "vars") and secrets (wrangler secret put). */
export interface Env {
  // Bindings
  ASSETS?: Fetcher;
  REELS_BUCKET: R2Bucket;
  SCHED_KV: KVNamespace;

  // Vars
  APP_ORIGIN: string;
  R2_PUBLIC_BASE_URL: string;
  R2_BUCKET_NAME: string;
  IG_GRAPH_VERSION: string;
  /** Facebook Login for Business configuration id (not a secret). */
  IG_LOGIN_CONFIG_ID: string;
  MAX_UPLOAD_BYTES: string;
  TICK_BUDGET_MS?: string;
  ENVIRONMENT?: string;

  // Secrets
  DATABASE_URL: string;
  R2_ACCOUNT_ID: string;
  R2_ACCESS_KEY_ID: string;
  R2_SECRET_ACCESS_KEY: string;
  IG_APP_ID: string;
  IG_APP_SECRET: string;
  TOKEN_ENCRYPTION_KEY: string;
  OWNER_EMAIL: string;
  OWNER_PASSWORD_HASH: string;
}

export const DEFAULT_MAX_UPLOAD_BYTES = 300 * 1024 * 1024;

export function maxUploadBytes(env: Env): number {
  const n = Number(env.MAX_UPLOAD_BYTES);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_MAX_UPLOAD_BYTES;
}

export function graphVersion(env: Env): string {
  return /^v\d+\.\d+$/.test(env.IG_GRAPH_VERSION ?? "") ? env.IG_GRAPH_VERSION : "v27.0";
}

/** Which integrations have their configuration present (never exposes values). */
export function integrationStatus(env: Env) {
  return {
    database: Boolean(env.DATABASE_URL),
    r2: Boolean(env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.R2_BUCKET_NAME && env.REELS_BUCKET),
    r2PublicBaseUrl: env.R2_PUBLIC_BASE_URL || null,
    instagramApp: Boolean(env.IG_APP_ID && env.IG_APP_SECRET && env.IG_LOGIN_CONFIG_ID),
    encryptionKey: Boolean(env.TOKEN_ENCRYPTION_KEY),
  };
}
