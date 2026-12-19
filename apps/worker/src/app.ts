import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { InvalidTransitionError } from "@reels/shared";
import type { Deps } from "./deps";
import type { AppEnv } from "./http";
import { ApiError } from "./lib/errors";
import { randomToken, timingSafeEqual } from "./lib/crypto";
import { isUniqueViolation } from "./db/types";
import { loadSession, SESSION_COOKIE } from "./auth/sessions";
import { authRoutes } from "./routes/auth";
import { apiRoutes } from "./routes";

/** Routes reachable without a session. */
const PUBLIC_PATHS = new Set(["/api/health", "/api/auth/login"]);

export interface AppOptions {
  /** Build the dependency set for one request. */
  makeDeps: (c: { env: unknown; executionCtx?: ExecutionContext }) => Deps;
  /** Called after the response so connections can be released. */
  release?: (d: Deps, c: { executionCtx?: ExecutionContext }) => void;
}

export function createApp(opts: AppOptions) {
  const app = new Hono<AppEnv>();

  // Request id, dependencies and security headers.
  app.use("*", async (c, next) => {
    c.set("requestId", randomToken(8));
    let ctx: ExecutionContext | undefined;
    try {
      ctx = c.executionCtx as unknown as ExecutionContext;
    } catch {
      ctx = undefined;
    }
    const d = opts.makeDeps({ env: c.env, executionCtx: ctx });
    c.set("deps", d);
    c.set("session", null);
    try {
      await next();
    } finally {
      opts.release?.(d, { executionCtx: ctx });
    }
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "strict-origin-when-cross-origin");
    c.header("X-Frame-Options", "DENY");
    c.header("Cache-Control", "no-store");
  });

  // Session + CSRF for all API routes except the public ones.
  app.use("/api/*", async (c, next) => {
    const d = c.get("deps");
    const token = getCookie(c, SESSION_COOKIE);
    if (token) c.set("session", await loadSession(d.db, token, d.now()));
    const path = new URL(c.req.url).pathname;
    if (PUBLIC_PATHS.has(path)) return next();

    const session = c.get("session");
    if (!session) throw new ApiError(401, "UNAUTHENTICATED", "Please sign in.");

    const method = c.req.method;
    if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
      const origin = c.req.header("origin");
      if (origin && d.env.APP_ORIGIN && origin !== d.env.APP_ORIGIN) {
        throw new ApiError(403, "BAD_ORIGIN", "Request blocked: unexpected origin.");
      }
      const header = c.req.header("x-csrf-token") ?? "";
      if (!timingSafeEqual(header, session.csrfToken)) {
        throw new ApiError(403, "CSRF", "Your session token is missing or out of date. Reload the page.");
      }
    }
    return next();
  });

  app.get("/api/health", (c) => c.json({ ok: true, time: c.get("deps").now().toISOString() }));
  app.route("/api/auth", authRoutes);
  app.route("/api", apiRoutes);

  app.notFound((c) => {
    if (new URL(c.req.url).pathname.startsWith("/api/")) {
      return c.json({ error: { code: "NOT_FOUND", message: "Unknown API route." } }, 404);
    }
    // Non-API paths are served by Workers Static Assets before reaching the Worker.
    return c.text("Not found", 404);
  });

  app.onError((err, c) => {
    const requestId = c.get("requestId");
    if (err instanceof ApiError) {
      return c.json({ error: { code: err.code, message: err.message, details: err.details, requestId } }, err.status);
    }
    if (err instanceof InvalidTransitionError) {
      return c.json({ error: { code: "INVALID_TRANSITION", message: err.message, requestId } }, 409);
    }
    if (isUniqueViolation(err)) {
      return c.json(
        { error: { code: "DUPLICATE", message: "That Reel already has an active schedule.", requestId } },
        409,
      );
    }
    console.error(JSON.stringify({ level: "error", requestId, path: c.req.path, message: (err as Error).message, stack: (err as Error).stack }));
    return c.json({ error: { code: "INTERNAL", message: "Something went wrong on the server. Try again.", requestId } }, 500);
  });

  return app;
}
