import { describe, expect, it } from "vitest";
import {
  DEFAULT_PROGRESS,
  mergeProgress,
  normalizeClearedLevels,
  progressFromClearedLevels,
  recordVictory,
} from "../src/lib/progression";

describe("campaign progress persistence", () => {
  it("normalizes the cleared level set", () => {
    expect(normalizeClearedLevels([3, 1, 3, 0, 6, "2", 2])).toEqual([1, 2, 3]);
  });

  it("derives unlocks and score from cleared levels", () => {
    expect(progressFromClearedLevels([1, 2, 4])).toEqual({
      unlockedLevel: 5,
      score: 7,
      clearedLevels: [1, 2, 4],
    });
  });

  it("merges local and server clears without losing either tab's victory", () => {
    const left = progressFromClearedLevels([1, 2]);
    const right = progressFromClearedLevels([1, 3]);
    expect(mergeProgress(left, right)).toEqual({
      unlockedLevel: 4,
      score: 6,
      clearedLevels: [1, 2, 3],
    });
  });

  it("records each victory once", () => {
    const once = recordVictory(DEFAULT_PROGRESS, 1);
    const twice = recordVictory(once, 1);
    expect(once).toEqual({ unlockedLevel: 2, score: 1, clearedLevels: [1] });
    expect(twice).toBe(once);
  });
});
