import type { Env } from "../env";
import { graphVersion } from "../env";
import type { IgContainerStatus, IgMedia, InstagramApi } from "../ports";
import { GraphError, GraphNetworkError } from "./errors";

/**
 * Instagram API with Instagram Login ("Business Login for Instagram"), host graph.instagram.com.
 * Docs: https://developers.facebook.com/docs/instagram-platform/content-publishing/
 * Access tokens are sent in POST bodies or query strings over HTTPS and never logged.
 */
export const IG_SCOPES = ["instagram_business_basic", "instagram_business_content_publish"] as const;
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
  const graph = `https://graph.instagram.com/${graphVersion(env)}`;

  return {
    authorizeUrl(state, redirectUri) {
      const u = new URL("https://www.instagram.com/oauth/authorize");
      u.searchParams.set("client_id", env.IG_APP_ID);
      u.searchParams.set("redirect_uri", redirectUri);
      u.searchParams.set("response_type", "code");
      u.searchParams.set("scope", IG_SCOPES.join(","));
      u.searchParams.set("state", state);
      return u.toString();
    },

    async exchangeCode(code, redirectUri) {
      const body = await call("POST", "https://api.instagram.com/oauth/access_token", {
        client_id: env.IG_APP_ID,
        client_secret: env.IG_APP_SECRET,
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
        code,
      });
      // Older responses wrap the payload in data[]; newer return it flat.
      const d = (Array.isArray(body.data) ? body.data[0] : body) as Json;
      const accessToken = str(d.access_token);
      if (!accessToken) throw new GraphError("No access token in response", null, null, null, false, 500);
      return { accessToken, expiresIn: null, userId: str(d.user_id) ?? undefined };
    },

    async exchangeLongLived(shortLivedToken) {
      const body = await call("GET", "https://graph.instagram.com/access_token", {
        grant_type: "ig_exchange_token",
        client_secret: env.IG_APP_SECRET,
        access_token: shortLivedToken,
      });
      return { accessToken: String(body.access_token), expiresIn: typeof body.expires_in === "number" ? body.expires_in : null };
    },

    async refreshToken(token) {
      const body = await call("GET", "https://graph.instagram.com/refresh_access_token", {
        grant_type: "ig_refresh_token",
        access_token: token,
      });
      return { accessToken: String(body.access_token), expiresIn: typeof body.expires_in === "number" ? body.expires_in : null };
    },

    async getMe(token) {
      const body = await call("GET", `${graph}/me`, {
        fields: "user_id,username,account_type,profile_picture_url",
        access_token: token,
      });
      return {
        userId: str(body.user_id) ?? str(body.id) ?? "",
        username: str(body.username) ?? "",
        accountType: str(body.account_type),
        profilePictureUrl: str(body.profile_picture_url),
      };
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
