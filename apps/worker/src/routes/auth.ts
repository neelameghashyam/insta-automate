import { Hono } from "hono";
import { deleteCookie, setCookie } from "hono/cookie";
import { loginSchema } from "@reels/shared";
import type { AppEnv } from "../http";
import { clientIp, deps, readJson, requireSession } from "../http";
import { ApiError, parse } from "../lib/errors";
import { timingSafeEqual, verifyPassword } from "../lib/crypto";
import { createSession, deleteSession, rateLimit, SESSION_COOKIE } from "../auth/sessions";

export const authRoutes = new Hono<AppEnv>()
  .post("/login", async (c) => {
    const { db, env, now } = deps(c);
    const ip = clientIp(c);
    if (!(await rateLimit(db, `login:${ip}`, 5, 15 * 60, now()))) {
      throw new ApiError(429, "RATE_LIMITED", "Too many sign-in attempts. Try again in 15 minutes.");
    }
    const { email, password } = parse(loginSchema, await readJson(c));
    if (!env.OWNER_EMAIL || !env.OWNER_PASSWORD_HASH) {
      throw new ApiError(503, "NOT_CONFIGURED", "Sign-in is not configured: set OWNER_EMAIL and OWNER_PASSWORD_HASH.");
    }
    // Always run the hash so the timing does not reveal whether the email matched.
    const passwordOk = await verifyPassword(password, env.OWNER_PASSWORD_HASH);
    const emailOk = timingSafeEqual(email.trim().toLowerCase(), env.OWNER_EMAIL.trim().toLowerCase());
    if (!passwordOk || !emailOk) throw new ApiError(401, "INVALID_CREDENTIALS", "Email or password is incorrect.");

    const [user] = await db.query<{ id: string }>(
      `INSERT INTO users (email) VALUES (lower($1)) ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email RETURNING id`,
      [env.OWNER_EMAIL.trim()],
    );
    const s = await createSession(db, user!.id, { ip, userAgent: c.req.header("user-agent") ?? null }, now());
    setCookie(c, SESSION_COOKIE, s.token, {
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
      path: "/",
      expires: s.expiresAt,
    });
    return c.json({ email: env.OWNER_EMAIL.toLowerCase(), csrfToken: s.csrfToken });
  })
  .post("/logout", async (c) => {
    const s = c.get("session");
    if (s) await deleteSession(deps(c).db, s.idHash);
    deleteCookie(c, SESSION_COOKIE, { path: "/", secure: true });
    return c.json({ ok: true });
  })
  .get("/me", (c) => {
    const s = requireSession(c);
    return c.json({ email: s.email, csrfToken: s.csrfToken });
  });
