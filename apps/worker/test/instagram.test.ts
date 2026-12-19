import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHarness, json, testEnv, type Harness } from "./helpers";
import { createInstagramClient } from "../src/instagram/client";
import { classifyError, GraphError, GraphNetworkError } from "../src/instagram/errors";
import { getActiveAccount, refreshIfNeeded } from "../src/instagram/accounts";
import { decryptSecret } from "../src/lib/crypto";

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
  await h.login();
});
afterEach(async () => {
  await h.close();
  vi.unstubAllGlobals();
});

async function connect(): Promise<Response> {
  const start = await h.call("GET", "/api/instagram/connect");
  expect(start.status).toBe(302);
  const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
  return h.call("GET", `/api/instagram/callback?code=abc%23_&state=${state}`);
}

describe("Instagram OAuth", () => {
  it("redirects to Instagram with a state and the callback URL", async () => {
    const res = await h.call("GET", "/api/instagram/connect");
    const loc = new URL(res.headers.get("location")!);
    expect(loc.searchParams.get("redirect_uri")).toBe("https://app.example.com/api/instagram/callback");
    expect(loc.searchParams.get("state")).toHaveLength(32);
  });

  it("exchanges the code, stores an encrypted long-lived token and never returns it", async () => {
    const res = await connect();
    expect(res.headers.get("location")).toBe("/settings?instagram=connected");
    expect(h.ig.calls.find((c) => c.method === "exchangeCode")!.args[0]).toBe("abc");
    const status = await json(await h.call("GET", "/api/instagram/status"));
    expect(status).toMatchObject({ status: "CONNECTED", username: "my.reels" });
    expect(JSON.stringify(status)).not.toContain("long-token");
    const acct = (await getActiveAccount(h.deps.db))!;
    expect(acct.encrypted_access_token).not.toContain("long-token");
    expect(await decryptSecret(acct.encrypted_access_token!, h.deps.env.TOKEN_ENCRYPTION_KEY)).toBe("long-token");
    expect(new Date(acct.token_expires_at!).getTime()).toBe(h.clock.now.getTime() + 60 * 86400_000);
  });

  it("rejects unknown, reused and expired states", async () => {
    expect((await h.call("GET", "/api/instagram/callback?code=x&state=bogus")).headers.get("location")).toContain("invalid_state");
    const start = await h.call("GET", "/api/instagram/connect");
    const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
    h.clock.now = new Date(h.clock.now.getTime() + 11 * 60_000);
    expect((await h.call("GET", `/api/instagram/callback?code=x&state=${state}`)).headers.get("location")).toContain("expired_state");
    expect((await h.call("GET", `/api/instagram/callback?code=x&state=${state}`)).headers.get("location")).toContain("invalid_state");
  });

  it("surfaces Meta errors and user denial", async () => {
    expect((await h.call("GET", "/api/instagram/callback?error=access_denied&error_description=User+denied")).headers.get("location")).toContain("User%20denied");
    h.ig.on("exchangeCode", new GraphError("Invalid authorization code", 100, null, "OAuthException", false, 400));
    expect((await connect()).headers.get("location")).toContain("Invalid%20authorization%20code");
  });

  it("marks the account invalid when the token stops working, and notifies once", async () => {
    await connect();
    h.ig.on("getMe", new GraphError("Session expired", 190, 463, "OAuthException", false, 400), new GraphError("Session expired", 190, 463, "OAuthException", false, 400));
    expect((await json(await h.call("POST", "/api/instagram/test"))).ok).toBe(false);
    await h.call("POST", "/api/instagram/test");
    expect((await json(await h.call("GET", "/api/instagram/status"))).status).toBe("INVALID");
    const n = await h.deps.db.query(`SELECT * FROM notifications WHERE type = 'AUTH_EXPIRED'`);
    expect(n).toHaveLength(1);
    // Reconnecting restores the account.
    await connect();
    expect((await json(await h.call("GET", "/api/instagram/status"))).status).toBe("CONNECTED");
  });

  it("disconnects and pauses publishing", async () => {
    await connect();
    await h.deps.db.query(`UPDATE application_settings SET value='true' WHERE key='publishing_enabled'`);
    await h.call("POST", "/api/instagram/disconnect");
    expect((await json(await h.call("GET", "/api/instagram/status"))).status).toBe("NOT_CONNECTED");
    const [s] = await h.deps.db.query<any>(`SELECT value FROM application_settings WHERE key='publishing_enabled'`);
    expect(s.value).toBe(false);
  });
});

describe("token refresh", () => {
  it("refreshes only inside the window and after 24 hours", async () => {
    await connect();
    let acct = (await getActiveAccount(h.deps.db))!;
    expect(await refreshIfNeeded(h.deps, acct)).toBe("not-needed");
    h.clock.now = new Date(h.clock.now.getTime() + 50 * 86400_000); // 10 days left
    acct = (await getActiveAccount(h.deps.db))!;
    expect(await refreshIfNeeded(h.deps, acct)).toBe("refreshed");
    acct = (await getActiveAccount(h.deps.db))!;
    expect(await decryptSecret(acct.encrypted_access_token!, h.deps.env.TOKEN_ENCRYPTION_KEY)).toBe("refreshed-token");
  });

  it("marks the account invalid when refresh hits an auth error", async () => {
    await connect();
    h.clock.now = new Date(h.clock.now.getTime() + 50 * 86400_000);
    h.ig.on("refreshToken", new GraphError("Token expired", 190, null, "OAuthException", false, 400));
    expect(await refreshIfNeeded(h.deps, (await getActiveAccount(h.deps.db))!)).toBe("failed");
    expect((await getActiveAccount(h.deps.db))!.connection_status).toBe("INVALID");
  });
});

describe("error classification", () => {
  const g = (code: number | null, http = 400, transient = false, sub: number | null = null) => new GraphError("x", code, sub, "OAuthException", transient, http);
  it.each([
    [g(190), "AUTH"],
    [g(10), "AUTH"],
    [g(4), "RATE_LIMIT"],
    [g(17), "RATE_LIMIT"],
    [g(32), "RATE_LIMIT"],
    [g(613), "RATE_LIMIT"],
    [g(9, 400, false, 2207042), "RATE_LIMIT"],
    [g(1), "TRANSIENT"],
    [g(2), "TRANSIENT"],
    [g(null, 503), "TRANSIENT"],
    [g(100, 400, true), "TRANSIENT"],
    [g(100), "PERMANENT"],
    [new GraphNetworkError("timeout"), "TRANSIENT"],
  ])("%s → %s", (err, expected) => {
    expect(classifyError(err)).toBe(expected);
  });
});

describe("Graph client (HTTP shape, fetch mocked)", () => {
  function mockFetch(responses: { status?: number; body: unknown }[]) {
    const calls: { url: string; init?: RequestInit }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        const r = responses.shift()!;
        return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
      }),
    );
    return calls;
  }

  it("creates a REELS container with the documented fields", async () => {
    const calls = mockFetch([{ body: { id: "c-1" } }]);
    const client = createInstagramClient(await testEnv());
    const id = await client.createReelContainer("TOKEN", "1784", { videoUrl: "https://media.example.com/a.mp4", caption: "Hi", shareToFeed: true });
    expect(id).toBe("c-1");
    expect(calls[0]!.url).toBe("https://graph.instagram.com/v23.0/1784/media");
    const body = new URLSearchParams(String(calls[0]!.init!.body));
    expect(Object.fromEntries(body)).toEqual({ media_type: "REELS", video_url: "https://media.example.com/a.mp4", caption: "Hi", share_to_feed: "true", access_token: "TOKEN" });
  });

  it("checks status_code and publishes with creation_id", async () => {
    const calls = mockFetch([{ body: { status_code: "FINISHED", id: "c-1" } }, { body: { id: "m-1" } }]);
    const client = createInstagramClient(await testEnv());
    expect((await client.getContainerStatus("T", "c-1")).statusCode).toBe("FINISHED");
    expect(calls[0]!.url).toContain("fields=status_code%2Cstatus");
    expect(await client.publishContainer("T", "1784", "c-1")).toBe("m-1");
    expect(calls[1]!.url).toBe("https://graph.instagram.com/v23.0/1784/media_publish");
    expect(String(calls[1]!.init!.body)).toContain("creation_id=c-1");
  });

  it("parses Graph errors", async () => {
    mockFetch([{ status: 400, body: { error: { message: "Invalid OAuth access token", type: "OAuthException", code: 190, error_subcode: 460 } } }]);
    const err = await createInstagramClient(await testEnv()).getMe("T").catch((e) => e);
    expect(err).toBeInstanceOf(GraphError);
    expect(err.code).toBe(190);
    expect(err.subcode).toBe(460);
  });

  it("wraps network failures", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("fetch failed"))));
    await expect(createInstagramClient(await testEnv()).getMe("T")).rejects.toBeInstanceOf(GraphNetworkError);
  });

  it("reads the publishing quota", async () => {
    mockFetch([{ body: { data: [{ quota_usage: 3, config: { quota_total: 100, quota_duration: 86400 } }] } }]);
    expect(await createInstagramClient(await testEnv()).getPublishingLimit("T", "1")).toEqual({ quotaUsage: 3, quotaTotal: 100 });
  });

  it("handles both OAuth token response shapes", async () => {
    mockFetch([{ body: { data: [{ access_token: "s1", user_id: 42 }] } }, { body: { access_token: "s2", user_id: 43 } }]);
    const client = createInstagramClient(await testEnv());
    expect(await client.exchangeCode("c", "r")).toMatchObject({ accessToken: "s1", userId: "42" });
    expect(await client.exchangeCode("c", "r")).toMatchObject({ accessToken: "s2", userId: "43" });
  });
});
