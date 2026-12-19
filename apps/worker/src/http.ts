import type { Context } from "hono";
import type { Deps } from "./deps";

export interface Session {
  idHash: string;
  userId: string;
  email: string;
  csrfToken: string;
  expiresAt: Date;
}

export type AppEnv = {
  Variables: {
    deps: Deps;
    session: Session | null;
    requestId: string;
  };
};

export type Ctx = Context<AppEnv>;

export function deps(c: Ctx): Deps {
  return c.get("deps");
}

export function requireSession(c: Ctx): Session {
  const s = c.get("session");
  if (!s) throw new Error("requireSession used on an unauthenticated route");
  return s;
}

export function clientIp(c: Ctx): string {
  return c.req.header("cf-connecting-ip") ?? c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
}

export async function readJson(c: Ctx): Promise<unknown> {
  const type = c.req.header("content-type") ?? "";
  if (!type.includes("application/json")) return {};
  try {
    return await c.req.json();
  } catch {
    return {};
  }
}
