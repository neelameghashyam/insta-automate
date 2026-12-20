/**
 * Test doubles. These exist ONLY under test/ and are never bundled into the Worker.
 */
import type { IgContainerStatus, IgMedia, IgProfile, IgTokenResult, InstagramApi, StorageService, StoredObject } from "../src/ports";
import { GraphError } from "../src/instagram/errors";

export class FakeStorage implements StorageService {
  objects = new Map<string, StoredObject>();
  multipart = new Map<string, { key: string; parts: number[] }>();
  deleted: string[] = [];
  urlStatus = new Map<string, number>();
  private seq = 0;

  constructor(private readonly publicBase: string) {}

  async presignPut(key: string) {
    return `https://acct.r2.cloudflarestorage.com/reels/${key}?X-Amz-Signature=fake`;
  }
  async createMultipart(key: string) {
    const id = `upload-${++this.seq}`;
    this.multipart.set(id, { key, parts: [] });
    return id;
  }
  async presignPart(key: string, uploadId: string, partNumber: number) {
    return `https://acct.r2.cloudflarestorage.com/reels/${key}?partNumber=${partNumber}&uploadId=${uploadId}&X-Amz-Signature=fake`;
  }
  async completeMultipart(key: string, uploadId: string) {
    if (!this.multipart.has(uploadId)) throw new Error("NoSuchUpload");
    this.multipart.delete(uploadId);
    if (!this.objects.has(key)) this.objects.set(key, { size: 1, contentType: "video/mp4" });
  }
  async abortMultipart(_key: string, uploadId: string) {
    this.multipart.delete(uploadId);
  }
  async head(key: string) {
    return this.objects.get(key) ?? null;
  }
  async delete(keys: string[]) {
    for (const k of keys) {
      this.objects.delete(k);
      this.deleted.push(k);
    }
  }
  publicUrl(key: string) {
    return `${this.publicBase}/${key}`;
  }
  /** Simulates a HEAD from the public custom domain. */
  checkUrl(url: string) {
    const key = url.replace(`${this.publicBase}/`, "");
    const forced = this.urlStatus.get(key);
    const obj = this.objects.get(key);
    const status = forced ?? (obj ? 200 : 404);
    return { ok: status >= 200 && status < 300, status, contentType: obj?.contentType ?? null, size: obj?.size ?? null };
  }
  /** Test helper: pretend the browser uploaded an object. */
  put(key: string, size: number, contentType = "video/mp4") {
    this.objects.set(key, { size, contentType });
  }
}

type Step<T> = T | Error | (() => T | Promise<T>);

/** Scriptable fake Graph API. Each method pops scripted responses, falling back to defaults. */
export class FakeInstagram implements InstagramApi {
  calls: { method: string; args: unknown[] }[] = [];
  script: Record<string, Step<unknown>[]> = {};
  containers = new Map<string, { status: IgContainerStatus; mediaId?: string; caption: string }>();
  media: IgMedia[] = [];
  profile: IgProfile = { userId: "17840000000000001", username: "my.reels", accountType: "MEDIA_CREATOR", profilePictureUrl: null };
  /** IN_PROGRESS polls before a container becomes FINISHED. */
  processingPolls = 1;
  private seq = 0;
  private polls = new Map<string, number>();

  on<K extends keyof InstagramApi>(method: K, ...steps: Step<unknown>[]) {
    (this.script[method] ??= []).push(...steps);
    return this;
  }

  private async next<T>(method: keyof InstagramApi, args: unknown[], fallback: () => T | Promise<T>): Promise<T> {
    this.calls.push({ method, args });
    const step = this.script[method]?.shift();
    if (step === undefined) return fallback();
    if (step instanceof Error) throw step;
    if (typeof step === "function") return (step as () => T)();
    return step as T;
  }

  count(method: keyof InstagramApi) {
    return this.calls.filter((c) => c.method === method).length;
  }

  authorizeUrl(state: string, redirectUri: string) {
    return `https://www.facebook.com/dialog/oauth?client_id=123&config_id=987&redirect_uri=${encodeURIComponent(redirectUri)}&state=${state}`;
  }
  exchangeCode(code: string, redirectUri: string) {
    return this.next<IgTokenResult>("exchangeCode", [code, redirectUri], () => ({ accessToken: "short-token", expiresIn: 3600, userId: this.profile.userId }));
  }
  exchangeLongLived(t: string) {
    return this.next<IgTokenResult>("exchangeLongLived", [t], () => ({ accessToken: "long-token", expiresIn: 60 * 86400 }));
  }
  refreshToken(t: string) {
    return this.next<IgTokenResult>("refreshToken", [t], () => ({ accessToken: "refreshed-token", expiresIn: 60 * 86400 }));
  }
  getMe(t: string) {
    return this.next<IgProfile>("getMe", [t], () => this.profile);
  }
  createReelContainer(token: string, igUserId: string, input: { videoUrl: string; caption: string; shareToFeed: boolean }) {
    return this.next<string>("createReelContainer", [token, igUserId, input], () => {
      const id = `container-${++this.seq}`;
      this.containers.set(id, { status: "IN_PROGRESS", caption: input.caption });
      return id;
    });
  }
  getContainerStatus(token: string, containerId: string) {
    return this.next("getContainerStatus", [token, containerId], () => {
      const c = this.containers.get(containerId);
      if (!c) throw new GraphError("Unsupported get request", 100, 33, "GraphMethodException", false, 400);
      if (c.status === "IN_PROGRESS") {
        const n = (this.polls.get(containerId) ?? 0) + 1;
        this.polls.set(containerId, n);
        if (n > this.processingPolls) c.status = "FINISHED";
      }
      return { statusCode: c.status, status: c.status === "ERROR" ? "Video format not supported" : null };
    });
  }
  publishContainer(token: string, igUserId: string, containerId: string) {
    return this.next<string>("publishContainer", [token, igUserId, containerId], () => {
      const c = this.containers.get(containerId);
      if (!c || c.status !== "FINISHED") throw new GraphError("Media not ready", 9007, 2207027, "OAuthException", false, 400);
      c.status = "PUBLISHED";
      c.mediaId = `media-${++this.seq}`;
      this.media.unshift({ id: c.mediaId, permalink: `https://www.instagram.com/reel/${c.mediaId}/`, timestamp: new Date().toISOString(), caption: c.caption });
      return c.mediaId;
    });
  }
  getMedia(token: string, mediaId: string) {
    return this.next<IgMedia>("getMedia", [token, mediaId], () => this.media.find((m) => m.id === mediaId) ?? { id: mediaId, permalink: null, timestamp: null, caption: null });
  }
  listRecentMedia(token: string, igUserId: string, limit: number) {
    return this.next<IgMedia[]>("listRecentMedia", [token, igUserId, limit], () => this.media.slice(0, limit));
  }
  getPublishingLimit(token: string, igUserId: string) {
    return this.next("getPublishingLimit", [token, igUserId], () => ({ quotaUsage: 0, quotaTotal: 100 }));
  }

  /** Test helper: simulate a publish that went through on Instagram's side even though our request failed. */
  forcePublished(containerId: string) {
    const c = this.containers.get(containerId)!;
    c.status = "PUBLISHED";
    c.mediaId = `media-${++this.seq}`;
    this.media.unshift({ id: c.mediaId, permalink: `https://www.instagram.com/reel/${c.mediaId}/`, timestamp: new Date().toISOString(), caption: c.caption });
    return c.mediaId;
  }
}
