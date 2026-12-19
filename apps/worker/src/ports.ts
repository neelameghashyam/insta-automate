/**
 * Interfaces for external systems. Production implementations live in r2/ and instagram/;
 * tests provide in-memory doubles (test/fakes.ts). Nothing here simulates publishing in production.
 */

export interface StoredObject {
  size: number;
  contentType: string | null;
}

export interface StorageService {
  presignPut(key: string, expiresSeconds?: number): Promise<string>;
  createMultipart(key: string, contentType: string): Promise<string>;
  presignPart(key: string, uploadId: string, partNumber: number, expiresSeconds?: number): Promise<string>;
  completeMultipart(key: string, uploadId: string, parts: { partNumber: number; etag: string }[]): Promise<void>;
  abortMultipart(key: string, uploadId: string): Promise<void>;
  head(key: string): Promise<StoredObject | null>;
  delete(keys: string[]): Promise<void>;
  publicUrl(key: string): string;
}

export interface IgTokenResult {
  accessToken: string;
  /** Seconds until expiry (long-lived tokens ≈ 60 days). */
  expiresIn: number | null;
  userId?: string;
}

export interface IgProfile {
  userId: string;
  username: string;
  accountType: string | null;
  profilePictureUrl: string | null;
}

export type IgContainerStatus = "EXPIRED" | "ERROR" | "FINISHED" | "IN_PROGRESS" | "PUBLISHED";

export interface IgMedia {
  id: string;
  permalink: string | null;
  timestamp: string | null;
  caption: string | null;
}

export interface InstagramApi {
  authorizeUrl(state: string, redirectUri: string): string;
  exchangeCode(code: string, redirectUri: string): Promise<IgTokenResult>;
  exchangeLongLived(shortLivedToken: string): Promise<IgTokenResult>;
  refreshToken(token: string): Promise<IgTokenResult>;
  getMe(token: string): Promise<IgProfile>;
  createReelContainer(
    token: string,
    igUserId: string,
    input: { videoUrl: string; caption: string; shareToFeed: boolean; coverUrl?: string | null },
  ): Promise<string>;
  getContainerStatus(token: string, containerId: string): Promise<{ statusCode: IgContainerStatus; status: string | null }>;
  publishContainer(token: string, igUserId: string, containerId: string): Promise<string>;
  getMedia(token: string, mediaId: string): Promise<IgMedia>;
  listRecentMedia(token: string, igUserId: string, limit: number): Promise<IgMedia[]>;
  getPublishingLimit(token: string, igUserId: string): Promise<{ quotaUsage: number; quotaTotal: number | null }>;
}

/** Checks a public URL is reachable the way Meta will fetch it. */
export type UrlChecker = (url: string) => Promise<{ ok: boolean; status: number; contentType: string | null; size: number | null }>;
