import type { ConnectionStatus, InstagramStatusDto } from "@reels/shared";
import type { Deps } from "../deps";
import type { Queryable } from "../db/types";
import { decryptSecret, encryptSecret } from "../lib/crypto";
import { clearDedupe, notify } from "../repos/notifications";
import { iso } from "../repos/posts";
import { classifyError, describeError } from "./errors";

export interface AccountRow {
  id: string;
  user_id: string;
  instagram_user_id: string;
  username: string;
  account_type: string | null;
  profile_picture_url: string | null;
  encrypted_access_token: string | null;
  token_expires_at: Date | string | null;
  token_refreshed_at: Date | string | null;
  connection_status: ConnectionStatus;
  last_error: string | null;
  created_at: Date | string;
}

/** The account used for publishing (connected or needing re-authorization). */
export async function getActiveAccount(q: Queryable): Promise<AccountRow | null> {
  const rows = await q.query<AccountRow>(
    `SELECT * FROM instagram_accounts WHERE connection_status IN ('CONNECTED','INVALID') ORDER BY updated_at DESC LIMIT 1`,
  );
  return rows[0] ?? null;
}

export function toStatusDto(a: AccountRow | null): InstagramStatusDto {
  if (!a) return { status: "NOT_CONNECTED", username: null, accountType: null, profilePictureUrl: null, tokenExpiresAt: null, lastError: null };
  return {
    status: a.connection_status,
    username: a.username,
    accountType: a.account_type,
    profilePictureUrl: a.profile_picture_url,
    tokenExpiresAt: iso(a.token_expires_at),
    lastError: a.last_error,
  };
}

export async function getAccessToken(d: Deps, a: AccountRow): Promise<string> {
  if (!a.encrypted_access_token) throw new Error("No access token stored. Reconnect Instagram.");
  return decryptSecret(a.encrypted_access_token, d.env.TOKEN_ENCRYPTION_KEY);
}

const authDedupeKey = (accountId: string) => `auth-expired:${accountId}`;

/** Store a connected account (insert or update by Instagram user id). */
export async function saveConnectedAccount(
  d: Deps,
  userId: string,
  profile: { userId: string; username: string; accountType: string | null; profilePictureUrl: string | null },
  token: { accessToken: string; expiresIn: number | null },
): Promise<AccountRow> {
  const encrypted = await encryptSecret(token.accessToken, d.env.TOKEN_ENCRYPTION_KEY);
  const now = d.now();
  // Unified Login system-user tokens normally never expire: store no expiry and skip refreshing.
  const expiresAt = token.expiresIn ? new Date(now.getTime() + token.expiresIn * 1000) : null;
  const row = await d.db.tx(async (q) => {
    // Only one account is active at a time; switching accounts disconnects the previous one.
    await q.query(
      `UPDATE instagram_accounts SET connection_status = 'DISCONNECTED', encrypted_access_token = NULL, updated_at = now()
        WHERE user_id = $1 AND instagram_user_id <> $2 AND connection_status <> 'DISCONNECTED'`,
      [userId, profile.userId],
    );
    const [r] = await q.query<AccountRow>(
      `INSERT INTO instagram_accounts (user_id, instagram_user_id, username, account_type, profile_picture_url, encrypted_access_token, token_expires_at, token_refreshed_at, connection_status, last_error)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'CONNECTED', NULL)
       ON CONFLICT (instagram_user_id) DO UPDATE SET
         user_id = EXCLUDED.user_id, username = EXCLUDED.username, account_type = EXCLUDED.account_type,
         profile_picture_url = EXCLUDED.profile_picture_url, encrypted_access_token = EXCLUDED.encrypted_access_token,
         token_expires_at = EXCLUDED.token_expires_at, token_refreshed_at = EXCLUDED.token_refreshed_at,
         connection_status = 'CONNECTED', last_error = NULL, updated_at = now()
       RETURNING *`,
      [userId, profile.userId, profile.username, profile.accountType, profile.profilePictureUrl, encrypted, expiresAt?.toISOString() ?? null, now.toISOString()],
    );
    return r!;
  });
  await clearDedupe(d.db, authDedupeKey(row.id));
  return row;
}

export async function markAccountInvalid(q: Queryable, account: AccountRow, reason: string): Promise<void> {
  await q.query(
    `UPDATE instagram_accounts SET connection_status = 'INVALID', last_error = $2, updated_at = now() WHERE id = $1 AND connection_status <> 'DISCONNECTED'`,
    [account.id, reason.slice(0, 500)],
  );
  await notify(q, {
    type: "AUTH_EXPIRED",
    title: "Instagram needs to be reconnected",
    body: `Publishing is on hold until you reconnect @${account.username}. ${reason}`.slice(0, 500),
    link: "/settings",
    dedupeKey: authDedupeKey(account.id),
  });
}

export const REFRESH_WHEN_DAYS_LEFT = 15;

/**
 * Refresh the token when it expires within 15 days and is at least 24 hours old. Tokens without an
 * expiry (Unified Login system-user tokens) are never refreshed.
 */
export async function refreshIfNeeded(d: Deps, a: AccountRow, force = false): Promise<"refreshed" | "not-needed" | "failed"> {
  if (a.connection_status !== "CONNECTED" || !a.encrypted_access_token || !a.token_expires_at) return "not-needed";
  const now = d.now().getTime();
  const expires = new Date(a.token_expires_at).getTime();
  const issued = new Date(a.token_refreshed_at ?? a.created_at).getTime();
  const due = force || expires - now < REFRESH_WHEN_DAYS_LEFT * 86_400_000;
  if (!due || now - issued < 24 * 3600_000) return "not-needed";
  try {
    const t = await d.ig.refreshToken(await getAccessToken(d, a));
    const encrypted = await encryptSecret(t.accessToken, d.env.TOKEN_ENCRYPTION_KEY);
    const expiresAt = t.expiresIn ? new Date(now + t.expiresIn * 1000) : null;
    await d.db.query(
      `UPDATE instagram_accounts SET encrypted_access_token = $2, token_expires_at = $3, token_refreshed_at = $4, last_error = NULL, updated_at = now() WHERE id = $1`,
      [a.id, encrypted, expiresAt?.toISOString() ?? null, new Date(now).toISOString()],
    );
    return "refreshed";
  } catch (err) {
    if (classifyError(err) === "AUTH") await markAccountInvalid(d.db, a, describeError(err));
    else await d.db.query(`UPDATE instagram_accounts SET last_error = $2, updated_at = now() WHERE id = $1`, [a.id, `Token refresh failed: ${describeError(err)}`.slice(0, 500)]);
    return "failed";
  }
}
