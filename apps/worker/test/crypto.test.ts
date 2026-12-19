import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret, hashPassword, randomToken, verifyPassword } from "../src/lib/crypto";

const key = Buffer.alloc(32, 7).toString("base64");
const otherKey = Buffer.alloc(32, 8).toString("base64");

describe("password hashing", () => {
  it("verifies the right password only", async () => {
    const h = await hashPassword("correct horse battery", 1000);
    expect(await verifyPassword("correct horse battery", h)).toBe(true);
    expect(await verifyPassword("wrong", h)).toBe(false);
    expect(await verifyPassword("x", "garbage")).toBe(false);
  });
});

describe("token encryption", () => {
  it("round-trips", async () => {
    const ct = await encryptSecret("IGQV-token", key);
    expect(ct.startsWith("v1:")).toBe(true);
    expect(ct).not.toContain("IGQV");
    expect(await decryptSecret(ct, key)).toBe("IGQV-token");
  });
  it("uses a fresh IV each time", async () => {
    expect(await encryptSecret("a", key)).not.toBe(await encryptSecret("a", key));
  });
  it("rejects tampering and wrong keys", async () => {
    const ct = await encryptSecret("secret", key);
    const tampered = ct.slice(0, -4) + (ct.endsWith("AAAA") ? "BBBB" : "AAAA");
    await expect(decryptSecret(tampered, key)).rejects.toThrow();
    await expect(decryptSecret(ct, otherKey)).rejects.toThrow();
  });
  it("rejects short keys", async () => {
    await expect(encryptSecret("a", "c2hvcnQ=")).rejects.toThrow(/32 bytes/);
  });
});

it("random tokens are url-safe and unique", () => {
  const a = randomToken();
  expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(randomToken()).not.toBe(a);
});
