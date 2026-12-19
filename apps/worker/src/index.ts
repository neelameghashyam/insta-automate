import { createApp } from "./app";
import { defaultUrlChecker, type Deps } from "./deps";
import type { Env } from "./env";
import { createNeonDb } from "./db/neon";
import { createR2Storage } from "./r2/storage";
import { createInstagramClient } from "./instagram/client";
import { runTick } from "./publishing/scheduler";

function makeDeps(env: Env): Deps {
  return {
    env,
    db: createNeonDb(env.DATABASE_URL),
    storage: createR2Storage(env),
    ig: createInstagramClient(env),
    kv: env.SCHED_KV,
    checkUrl: defaultUrlChecker,
    now: () => new Date(),
  };
}

const app = createApp({
  makeDeps: ({ env }) => makeDeps(env as Env),
  release: (d, { executionCtx }) => {
    const p = d.db.close().catch(() => {});
    if (executionCtx) executionCtx.waitUntil(p);
  },
});

export default {
  fetch: app.fetch,

  /** Cron Trigger ("* * * * *"): runs with no browser involved. */
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    const d = makeDeps(env);
    const run = runTick(d, {})
      .then((r) => {
        if (r.outcome !== "GATED") console.log(JSON.stringify({ level: "info", where: "scheduler", cron: controller.cron, ...r }));
      })
      .catch((err) => console.error(JSON.stringify({ level: "error", where: "scheduler", message: (err as Error).message })))
      .finally(() => d.db.close().catch(() => {}));
    ctx.waitUntil(run);
  },
} satisfies ExportedHandler<Env>;
