import { describe, expect, it } from "vitest";
import { captionProblems, composeCaption, countHashtags, filenameKey, normalizeHashtags } from "../src/captions";

describe("captions and hashtags", () => {
  it("normalizes a free-form hashtag cell", () => {
    expect(normalizeHashtags("travel, #india  reels;#Travel ##food  #street-food")).toBe("#travel #india #reels #food #streetfood");
    expect(normalizeHashtags("  ")).toBe("");
    expect(normalizeHashtags("#ಕನ್ನಡ #हिंदी")).toBe("#ಕನ್ನಡ #हिंदी");
  });

  it("appends hashtags after a blank line without duplicating ones already in the caption", () => {
    expect(composeCaption("Sunset at the beach 🌅 #travel", "travel, beach")).toBe("Sunset at the beach 🌅 #travel\n\n#beach");
    expect(composeCaption("  Just text  ")).toBe("Just text");
    expect(composeCaption("", "a b")).toBe("#a #b");
    expect(composeCaption("line1\r\nline2", "")).toBe("line1\nline2");
  });

  it("flags Instagram limits", () => {
    expect(captionProblems("ok #a #b")).toEqual([]);
    const many = Array.from({ length: 31 }, (_, i) => `#t${i}`).join(" ");
    expect(countHashtags(many)).toBe(31);
    expect(captionProblems(many)).toEqual(["31 hashtags; Instagram allows 30."]);
    expect(captionProblems("x".repeat(2201))[0]).toMatch(/2,201 characters/);
  });

  it("matches file names loosely", () => {
    expect(filenameKey("C:\\Reels\\Reel_001.MP4")).toBe("reel_001");
    expect(filenameKey("  reel_001 ")).toBe("reel_001");
    expect(filenameKey("clip.mov")).toBe("clip");
  });
});
