import { describe, expect, it } from "vitest";

import { getAICaptureTaunt } from "../src/lib/ai-taunts";
import type { PieceType } from "../src/lib/xiangqi";

const PIECE_TYPES: readonly PieceType[] = [
  "soldier",
  "horse",
  "cannon",
  "chariot",
  "elephant",
  "advisor",
  "general",
];

describe("AI capture taunts", () => {
  it.each(PIECE_TYPES)("provides a visible icon and line for %s", (type) => {
    const taunt = getAICaptureTaunt(type, 1);

    expect(taunt.icon.length).toBeGreaterThan(0);
    expect(taunt.text.length).toBeGreaterThan(8);
  });

  it("rotates deterministic variants by ply", () => {
    expect(getAICaptureTaunt("soldier", 0)).not.toEqual(
      getAICaptureTaunt("soldier", 1),
    );
    expect(getAICaptureTaunt("soldier", 2)).toEqual(
      getAICaptureTaunt("soldier", 0),
    );
  });
});
