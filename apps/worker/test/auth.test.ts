import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHarness, json, TEST_EMAIL, TEST_PASSWORD, type Harness } from "./helpers";

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});
afterEach(async () => {
  await h.close();
});

describe("authentication", () => {
  it("health is public", async () => {
    expect((await h.call("GET", "/api/health")).status).toBe(200);
  });

  it("protected routes require a session", async () => {
    const res = await h.call("GET", "/api/auth/me");
    expect(res.status).toBe(401);
    expect((await json(res)).error.code).toBe("UNAUTHENTICATED");
  });

  it("rejects a wrong password with a clear message", async () => {
    const res = await h.call("POST", "/api/auth/login", { email: TEST_EMAIL, password: "nope" });
    expect(res.status).toBe(401);
    expect((await json(res)).error.message).toMatch(/incorrect/);
  });

  it("rejects a different email", async () => {
    const res = await h.call("POST", "/api/auth/login", { email: "other@example.com", password: TEST_PASSWORD });
    expect(res.status).toBe(401);
  });

  it("logs in with a secure HttpOnly cookie and returns a CSRF token", async () => {
    const res = await h.call("POST", "/api/auth/login", { email: TEST_EMAIL.toUpperCase(), password: TEST_PASSWORD });
    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toMatch(/^__Host-sid=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect((await json(res)).csrfToken).toBeTruthy();
  });

  it("rate-limits repeated failures", async () => {
    for (let i = 0; i < 5; i++) await h.call("POST", "/api/auth/login", { email: TEST_EMAIL, password: "x" });
    const res = await h.call("POST", "/api/auth/login", { email: TEST_EMAIL, password: TEST_PASSWORD });
    expect(res.status).toBe(429);
  });

  it("requires the CSRF token on mutations", async () => {
    await h.login();
    const ok = await h.call("POST", "/api/auth/logout");
    expect(ok.status).toBe(200);

    await h.login();
    const noCsrf = await h.call("POST", "/api/auth/logout", undefined, { "x-csrf-token": "wrong" });
    expect(noCsrf.status).toBe(403);
  });

  it("blocks cross-origin mutations", async () => {
    await h.login();
    const res = await h.call("POST", "/api/auth/logout", undefined, { origin: "https://evil.example" });
    expect(res.status).toBe(403);
  });

  it("expires sessions", async () => {
    await h.login();
    expect((await h.call("GET", "/api/auth/me")).status).toBe(200);
    h.clock.now = new Date(h.clock.now.getTime() + 31 * 86_400_000);
    expect((await h.call("GET", "/api/auth/me")).status).toBe(401);
  });

  it("sets security headers", async () => {
    const res = await h.call("GET", "/api/health");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
  });
});
