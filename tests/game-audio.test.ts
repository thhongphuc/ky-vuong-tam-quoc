import { describe, expect, it } from "vitest";
import { pickVietnameseVoice } from "../src/lib/game-audio";

describe("Vietnamese speech voice selection", () => {
  it("prefers an exact vi-VN voice", () => {
    const voice = pickVietnameseVoice([
      { lang: "vi", name: "Vietnamese fallback" },
      { lang: "vi-VN", name: "Microsoft Hoài" },
      { lang: "en-US", name: "English voice" },
    ]);
    expect(voice?.name).toBe("Microsoft Hoài");
  });

  it("accepts underscore locale tags and Vietnamese voice names", () => {
    expect(pickVietnameseVoice([{ lang: "vi_VN", name: "Local voice" }])?.lang).toBe("vi_VN");
    expect(pickVietnameseVoice([{ lang: "und", name: "Tiếng Việt" }])?.name).toBe("Tiếng Việt");
  });

  it("returns null instead of selecting an unrelated fallback voice", () => {
    expect(pickVietnameseVoice([{ lang: "en-US", name: "English voice" }])).toBeNull();
  });
});
