import { Hono } from "hono";
import type { AppEnv } from "../http";
import { deps, requireSession } from "../http";
import { ApiError } from "../lib/errors";
import { randomToken } from "../lib/crypto";
import { integrationStatus } from "../env";
import { classifyError, describeError } from "../instagram/errors";
import { getAccessToken, getActiveAccount, markAccountInvalid, refreshIfNeeded, saveConnectedAccount, toStatusDto } from "../instagram/accounts";
import { updateSettings } from "../repos/settings";
import { setEnabledFlag } from "../publishing/gate";
import { rateLimit } from "../auth/sessions";

const OAUTH_STATE_TTL_MS = 10 * 60_000;

function redirectUri(origin: string) {
  return `${origin.replace(/\/+$/, "")}/api/instagram/callback`;
}

export const instagramRoutes = new Hono<AppEnv>()
  .get("/status", async (c) => c.json(toStatusDto(await getActiveAccount(deps(c).db))))

  /** Start OAuth: a top-level navigation from the Settings page. */
  .get("/connect", async (c) => {
    const d = deps(c);
    const session = requireSession(c);
    if (!integrationStatus(d.env).instagramApp) {
      throw new ApiError(503, "NOT_CONFIGURED", "Instagram is not configured: set IG_APP_ID, IG_APP_SECRET and IG_LOGIN_CONFIG_ID.");
    }
    if (!d.env.TOKEN_ENCRYPTION_KEY) throw new ApiError(503, "NOT_CONFIGURED", "TOKEN_ENCRYPTION_KEY is not configured.");
    const state = randomToken(24);
    await d.db.query(`DELETE FROM oauth_states WHERE expires_at < $1`, [d.now().toISOString()]);
    await d.db.query(`INSERT INTO oauth_states (state, session_id_hash, expires_at) VALUES ($1, $2, $3)`, [
      state,
      session.idHash,
      new Date(d.now().getTime() + OAUTH_STATE_TTL_MS).toISOString(),
    ]);
    return c.redirect(d.ig.authorizeUrl(state, redirectUri(d.env.APP_ORIGIN)), 302);
  })

  /** OAuth callback from Meta's login dialog. Always ends with a redirect back to Settings. */
  .get("/callback", async (c) => {
    const d = deps(c);
    const session = requireSession(c);
    const back = (q: string) => c.redirect(`/settings?${q}`, 302);
    const { code, state, error, error_description: errorDescription } = c.req.query();
    if (error) return back(`instagram_error=${encodeURIComponent(errorDescription || error)}`);
    if (!code || !state) return back("instagram_error=missing_code");

    const rows = await d.db.query<{ session_id_hash: string; expires_at: Date | string }>(
      `DELETE FROM oauth_states WHERE state = $1 RETURNING session_id_hash, expires_at`,
      [state],
    );
    const st = rows[0];
    if (!st || st.session_id_hash !== session.idHash) return back("instagram_error=invalid_state");
    if (new Date(st.expires_at).getTime() < d.now().getTime()) return back("instagram_error=expired_state");

    try {
      const short = await d.ig.exchangeCode(code.replace(/#_$/, ""), redirectUri(d.env.APP_ORIGIN));
      const long = await d.ig.exchangeLongLived(short.accessToken);
      const profile = await d.ig.getMe(long.accessToken);
      if (!profile.userId) throw new Error("Instagram did not return an account id.");
      await saveConnectedAccount(d, session.userId, profile, long);
      return back("instagram=connected");
    } catch (err) {
      console.error(JSON.stringify({ level: "error", where: "instagram-callback", message: describeError(err) }));
      return back(`instagram_error=${encodeURIComponent(describeError(err).slice(0, 200))}`);
    }
  })

  /** Check the stored token still works. */
  .post("/test", async (c) => {
    const d = deps(c);
    const session = requireSession(c);
    if (!(await rateLimit(d.db, `ig-test:${session.userId}`, 20, 3600, d.now()))) {
      throw new ApiError(429, "RATE_LIMITED", "Too many connection tests. Try again later.");
    }
    const account = await getActiveAccount(d.db);
    if (!account) throw new ApiError(409, "NOT_CONNECTED", "Connect an Instagram account first.");
    try {
      const me = await d.ig.getMe(await getAccessToken(d, account));
      await d.db.query(
        `UPDATE instagram_accounts SET connection_status = 'CONNECTED', username = $2, account_type = $3, profile_picture_url = $4, last_error = NULL, updated_at = now() WHERE id = $1`,
        [account.id, me.username || account.username, me.accountType, me.profilePictureUrl],
      );
      return c.json({ ok: true, message: `Connected as @${me.username || account.username}.`, status: toStatusDto(await getActiveAccount(d.db)) });
    } catch (err) {
      if (classifyError(err) === "AUTH") await markAccountInvalid(d.db, account, describeError(err));
      return c.json({ ok: false, message: describeError(err), status: toStatusDto(await getActiveAccount(d.db)) });
    }
  })

  .post("/refresh", async (c) => {
    const d = deps(c);
    const account = await getActiveAccount(d.db);
    if (!account) throw new ApiError(409, "NOT_CONNECTED", "Connect an Instagram account first.");
    const result = await refreshIfNeeded(d, account, true);
    const messages = {
      refreshed: "Access token refreshed.",
      "not-needed": "Nothing to refresh: the token does not expire, was issued less than 24 hours ago, or needs reconnecting.",
      failed: "Refreshing failed. See the error on the Instagram card.",
    };
    return c.json({ result, message: messages[result], status: toStatusDto(await getActiveAccount(d.db)) });
  })

  .post("/disconnect", async (c) => {
    const d = deps(c);
    await d.db.query(
      `UPDATE instagram_accounts SET connection_status = 'DISCONNECTED', encrypted_access_token = NULL, updated_at = now() WHERE connection_status <> 'DISCONNECTED'`,
    );
    await updateSettings(d.db, { publishingEnabled: false });
    await setEnabledFlag(d.kv, false);
    return c.json({ ok: true, status: toStatusDto(null) });
  });
