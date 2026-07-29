import { describe, expect, it } from "vitest";
import {
  isValidRoomToken,
  parseExpectedPly,
  parseMove,
  parsePlayerName,
  parseRoomChatText,
} from "../src/lib/rooms/protocol";

describe("online room protocol validation", () => {
  it("accepts opaque base64url room tokens and rejects guessable or unsafe paths", () => {
    expect(isValidRoomToken("Rz8y9FaUo7mQ1eNw4pLs6vCxB2kH3dTg")).toBe(true);
    expect(isValidRoomToken("abc123")).toBe(false);
    expect(isValidRoomToken("../../rooms/secret-token-value")).toBe(false);
    expect(isValidRoomToken("token with spaces that is long enough")).toBe(false);
  });

  it("parses only integer coordinates inside the 9 by 10 board", () => {
    expect(parseMove({ from: { x: 0, y: 6 }, to: { x: 0, y: 5 } })).toEqual({
      from: { x: 0, y: 6 },
      to: { x: 0, y: 5 },
    });
    expect(parseMove({ from: { x: -1, y: 6 }, to: { x: 0, y: 5 } })).toBeNull();
    expect(parseMove({ from: { x: 0, y: 6 }, to: { x: 9, y: 5 } })).toBeNull();
    expect(parseMove({ from: { x: 0.5, y: 6 }, to: { x: 0, y: 5 } })).toBeNull();
  });

  it("bounds optimistic concurrency versions", () => {
    expect(parseExpectedPly(0)).toBe(0);
    expect(parseExpectedPly(42)).toBe(42);
    expect(parseExpectedPly(-1)).toBeNull();
    expect(parseExpectedPly("42")).toBeNull();
    expect(parseExpectedPly(10_001)).toBeNull();
  });

  it("normalizes safe room names and rejects blank, long, or control-character names", () => {
    expect(parsePlayerName("  Cường   Bro  ")).toBe("Cường Bro");
    expect(parsePlayerName("Hội Kỳ Thủ 🐉")).toBe("Hội Kỳ Thủ 🐉");
    expect(parsePlayerName("   ")).toBeNull();
    expect(parsePlayerName("a".repeat(25))).toBeNull();
    expect(parsePlayerName("Tên\nxuống dòng")).toBeNull();
  });

  it("normalizes bounded single-line chat messages", () => {
    expect(parseRoomChatText("  Hay   lắm bro!  ")).toBe("Hay lắm bro!");
    expect(parseRoomChatText("😂")).toBe("😂");
    expect(parseRoomChatText("   ")).toBeNull();
    expect(parseRoomChatText("a".repeat(161))).toBeNull();
    expect(parseRoomChatText("xuống\ndòng")).toBeNull();
  });
});
