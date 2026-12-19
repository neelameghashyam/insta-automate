import type { Db } from "./db/types";
import type { Env } from "./env";
import type { KvLike } from "./lib/kv";
import type { InstagramApi, StorageService, UrlChecker } from "./ports";

/** Everything a request handler or scheduler tick needs; injected so tests can swap implementations. */
export interface Deps {
  env: Env;
  db: Db;
  storage: StorageService;
  ig: InstagramApi;
  kv: KvLike;
  checkUrl: UrlChecker;
  now: () => Date;
}

export const defaultUrlChecker: UrlChecker = async (url) => {
  const res = await fetch(url, { method: "HEAD", redirect: "follow", signal: AbortSignal.timeout(10_000) });
  const len = res.headers.get("content-length");
  return {
    ok: res.ok,
    status: res.status,
    contentType: res.headers.get("content-type"),
    size: len ? Number(len) : null,
  };
};
