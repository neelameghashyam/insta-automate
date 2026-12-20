import { expect } from "vitest";
import { createApp } from "../src/app";
import type { Deps } from "../src/deps";
import type { Env } from "../src/env";
import { hashPassword } from "../src/lib/crypto";
import { memoryKv } from "../src/lib/kv";
import { createTestDb } from "./pgliteDb";
import { FakeInstagram, FakeStorage } from "./fakes";

export const TEST_PASSWORD = "correct horse battery staple";
export const TEST_EMAIL = "owner@example.com";
let cachedHash: string | null = null;

export async function testEnv(overrides: Partial<Env> = {}): Promise<Env> {
  cachedHash ??= await hashPassword(TEST_PASSWORD, 1000);
  return {
    REELS_BUCKET: {} as R2Bucket,
    SCHED_KV: {} as KVNamespace,
    APP_ORIGIN: "https://app.example.com",
    R2_PUBLIC_BASE_URL: "https://media.example.com",
    R2_BUCKET_NAME: "reels",
    IG_GRAPH_VERSION: "v27.0",
    IG_LOGIN_CONFIG_ID: "987",
    MAX_UPLOAD_BYTES: String(300 * 1024 * 1024),
    DATABASE_URL: "postgres://test",
    R2_ACCOUNT_ID: "acct",
    R2_ACCESS_KEY_ID: "AKIATEST",
    R2_SECRET_ACCESS_KEY: "r2-secret-value",
    IG_APP_ID: "123",
    IG_APP_SECRET: "ig-secret-value",
    TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 3).toString("base64"),
    OWNER_EMAIL: TEST_EMAIL,
    OWNER_PASSWORD_HASH: cachedHash,
    ...overrides,
  };
}

export interface Harness {
  deps: Deps;
  storage: FakeStorage;
  ig: FakeInstagram;
  clock: { now: Date };
  app: ReturnType<typeof createApp>;
  /** Fetch against the app with the session cookie + CSRF header once logged in. */
  call: (method: string, path: string, body?: unknown, headers?: Record<string, string>) => Promise<Response>;
  login: () => Promise<void>;
  close: () => Promise<void>;
}

export async function createHarness(envOverrides: Partial<Env> = {}): Promise<Harness> {
  const db = await createTestDb();
  const env = await testEnv(envOverrides);
  const storage = new FakeStorage(env.R2_PUBLIC_BASE_URL);
  const ig = new FakeInstagram();
  const clock = { now: new Date("2026-12-19T10:00:00Z") };
  const deps: Deps = {
    env,
    db,
    storage,
    ig,
    kv: memoryKv(),
    checkUrl: async (url) => storage.checkUrl(url),
    now: () => new Date(clock.now),
  };
  const app = createApp({ makeDeps: () => deps });
  let cookie = "";
  let csrf = "";
  const call: Harness["call"] = async (method, path, body, headers = {}) => {
    const h: Record<string, string> = { ...headers };
    if (cookie) h.cookie = cookie;
    if (csrf && method !== "GET" && !("x-csrf-token" in h)) h["x-csrf-token"] = csrf;
    if (body !== undefined) h["content-type"] = "application/json";
    return app.request(path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  };
  return {
    deps,
    storage,
    ig,
    clock,
    app,
    call,
    async login() {
      const res = await call("POST", "/api/auth/login", { email: TEST_EMAIL, password: TEST_PASSWORD });
      if (res.status !== 200) throw new Error(`login failed: ${res.status} ${await res.text()}`);
      cookie = (res.headers.get("set-cookie") ?? "").split(";")[0]!;
      csrf = ((await res.json()) as { csrfToken: string }).csrfToken;
    },
    close: () => db.close(),
  };
}

export async function json<T = any>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

const MB = 1024 * 1024;

/** Run the full init → (browser PUT) → complete flow. */
export async function uploadVideo(h: Harness, filename = "reel_001.mp4", size = 5 * MB) {
  const init = await json(await h.call("POST", "/api/uploads/init", { filename, size, contentType: "video/mp4" }));
  h.storage.put(init.objectKey, size);
  h.storage.put(init.objectKey.replace(/\.mp4$/, ".jpg"), 1000, "image/jpeg");
  const done = await h.call("POST", `/api/uploads/${init.videoId}/complete`, {
    durationMs: 30_000,
    width: 1080,
    height: 1920,
    hasThumbnail: true,
  });
  expect(done.status).toBe(200);
  return json(done);
}

