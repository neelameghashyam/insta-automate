import type { Env } from "../env";
import { graphVersion } from "../env";
import type { IgContainerStatus, IgMedia, InstagramApi } from "../ports";
import { GraphError, GraphNetworkError } from "./errors";

/**
 * Instagram API with Unified Login (Meta's setup for new apps), host graph.facebook.com.
 * Docs: https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/
 * Login goes through a Facebook Login for Business configuration (IG_LOGIN_CONFIG_ID); the permissions
 * (instagram_basic, instagram_content_publish) are set in that configuration, not as a scope parameter.
 * The code exchange returns a Business Integration System User access token, which by default never expires.
 * Access tokens are sent in POST bodies or query strings over HTTPS and never logged.
 */
const TIMEOUT_MS = 20_000;

type Json = Record<string, unknown>;

async function call(method: "GET" | "POST", url: string, params: Record<string, string>): Promise<Json> {
  let res: Response;
  try {
    if (method === "GET") {
      const u = new URL(url);
      for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
      res = await fetch(u, { method, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } else {
      res = await fetch(url, {
        method,
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(params),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    }
  } catch (err) {
    const e = err as Error;
    throw new GraphNetworkError(e.name === "TimeoutError" ? "request timed out" : e.message);
  }
  const body: Json = await res.json().then((b) => (b && typeof b === "object" ? (b as Json) : {}), () => ({}));
  const error = (body.error ?? (body.error_type ? body : null)) as Json | null;
  if (!res.ok || error) {
    const message = String(error?.message ?? error?.error_message ?? `HTTP ${res.status}`);
    throw new GraphError(
      message,
      typeof error?.code === "number" ? error.code : null,
      typeof error?.error_subcode === "number" ? error.error_subcode : null,
      typeof error?.type === "string" ? error.type : typeof error?.error_type === "string" ? error.error_type : null,
      error?.is_transient === true,
      res.status,
    );
  }
  return body;
}

const str = (v: unknown): string | null => (typeof v === "string" ? v : typeof v === "number" ? String(v) : null);

export function createInstagramClient(env: Env): InstagramApi {
  const graph = `https://graph.facebook.com/${graphVersion(env)}`;

  function tokenResult(token: string, expiresIn: unknown) {
    return { accessToken: token, expiresIn: typeof expiresIn === "number" && expiresIn > 0 ? expiresIn : null };
  }

  return {
    authorizeUrl(state, redirectUri) {
      const u = new URL("https://www.facebook.com/dialog/oauth");
      u.searchParams.set("client_id", env.IG_APP_ID);
      u.searchParams.set("config_id", env.IG_LOGIN_CONFIG_ID);
      u.searchParams.set("redirect_uri", redirectUri);
      u.searchParams.set("response_type", "code");
      u.searchParams.set("state", state);
      return u.toString();
    },

    async exchangeCode(code, redirectUri) {
      const body = await call("GET", `${graph}/oauth/access_token`, {
        client_id: env.IG_APP_ID,
        client_secret: env.IG_APP_SECRET,
        redirect_uri: redirectUri,
        code,
      });
      const accessToken = str(body.access_token);
      if (!accessToken) throw new GraphError("No access token in response", null, null, null, false, 500);
      return tokenResult(accessToken, body.expires_in);
    },

    // A system-user token is already long-lived: nothing to exchange.
    async exchangeLongLived(token) {
      return { accessToken: token, expiresIn: null };
    },

    // System-user tokens cannot be refreshed; confirm it still works and keep it.
    async refreshToken(token) {
      await call("GET", `${graph}/me`, { fields: "id", access_token: token });
      return { accessToken: token, expiresIn: null };
    },

    async getMe(token) {
      const list = await call("GET", `${graph}/me/assigned_instagram_accounts`, { fields: "id,username", access_token: token });
      const first = (Array.isArray(list.data) ? list.data[0] : undefined) as Json | undefined;
      const userId = str(first?.id);
      if (!userId) {
        throw new GraphError("No Instagram account was shared with this app. Reconnect and select your Instagram account.", null, null, null, false, 400);
      }
      let profilePictureUrl: string | null = null;
      try {
        const p = await call("GET", `${graph}/${encodeURIComponent(userId)}`, { fields: "profile_picture_url", access_token: token });
        profilePictureUrl = str(p.profile_picture_url);
      } catch {
        // The picture is cosmetic; the account still works without it.
      }
      return { userId, username: str(first?.username) ?? "", accountType: null, profilePictureUrl };
    },

    async createReelContainer(token, igUserId, input) {
      const params: Record<string, string> = {
        media_type: "REELS",
        video_url: input.videoUrl,
        caption: input.caption,
        share_to_feed: String(input.shareToFeed),
        access_token: token,
      };
      if (input.coverUrl) params.cover_url = input.coverUrl;
      const body = await call("POST", `${graph}/${encodeURIComponent(igUserId)}/media`, params);
      const id = str(body.id);
      if (!id) throw new GraphError("No container id in response", null, null, null, false, 500);
      return id;
    },

    async getContainerStatus(token, containerId) {
      const body = await call("GET", `${graph}/${encodeURIComponent(containerId)}`, { fields: "status_code,status", access_token: token });
      return { statusCode: String(body.status_code) as IgContainerStatus, status: str(body.status) };
    },

    async publishContainer(token, igUserId, containerId) {
      const body = await call("POST", `${graph}/${encodeURIComponent(igUserId)}/media_publish`, { creation_id: containerId, access_token: token });
      const id = str(body.id);
      if (!id) throw new GraphError("No media id in response", null, null, null, false, 500);
      return id;
    },

    async getMedia(token, mediaId) {
      const body = await call("GET", `${graph}/${encodeURIComponent(mediaId)}`, { fields: "id,permalink,timestamp,caption", access_token: token });
      return toMedia(body);
    },

    async listRecentMedia(token, igUserId, limit) {
      const body = await call("GET", `${graph}/${encodeURIComponent(igUserId)}/media`, {
        fields: "id,permalink,timestamp,caption",
        limit: String(limit),
        access_token: token,
      });
      return Array.isArray(body.data) ? (body.data as Json[]).map(toMedia) : [];
    },

    async getPublishingLimit(token, igUserId) {
      const body = await call("GET", `${graph}/${encodeURIComponent(igUserId)}/content_publishing_limit`, {
        fields: "quota_usage,config",
        access_token: token,
      });
      const d = (Array.isArray(body.data) ? body.data[0] : body) as Json | undefined;
      const config = (d?.config ?? {}) as Json;
      return {
        quotaUsage: typeof d?.quota_usage === "number" ? d.quota_usage : 0,
        quotaTotal: typeof config.quota_total === "number" ? config.quota_total : null,
      };
    },
  };
}

function toMedia(b: Json): IgMedia {
  return { id: String(b.id), permalink: str(b.permalink), timestamp: str(b.timestamp), caption: str(b.caption) };
}
