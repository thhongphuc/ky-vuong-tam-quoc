import { describe, expect, it } from "vitest";
import {
  compareRoomRevision,
  roomRevision,
  shouldAcceptRoomRevision,
  shouldDeliverRoomRevision,
  type RoomRevision,
} from "../src/lib/rooms/realtime";

const CURRENT: RoomRevision = {
  gameId: "game-a",
  version: 7,
  lastAction: "move",
};

describe("online room revision ordering", () => {
  it("normalizes Postgres bigint strings and rejects unsafe cursors", () => {
    expect(roomRevision("game-a", "8", "reset")).toEqual({
      gameId: "game-a",
      version: 8,
      lastAction: "reset",
    });
    expect(roomRevision("", 1, "move")).toBeNull();
    expect(roomRevision("game-a", -1, "move")).toBeNull();
    expect(roomRevision("game-a", "not-a-version", "move")).toBeNull();
    expect(roomRevision("game-a", Number.MAX_SAFE_INTEGER + 1, "move")).toBeNull();
  });

  it("accepts a new room even when its version is lower", () => {
    const incoming = roomRevision("game-b", 0, "create");
    expect(incoming).not.toBeNull();
    expect(compareRoomRevision(CURRENT, incoming!)).toBe("new-game");
  });

  it("delivers a higher version even when reset lowers game ply", () => {
    const incoming = roomRevision("game-a", 8, "reset");
    const order = compareRoomRevision(CURRENT, incoming!);
    expect(order).toBe("newer");
    expect(shouldAcceptRoomRevision(order)).toBe(true);
    expect(shouldDeliverRoomRevision(order)).toBe(true);
  });

  it("deduplicates Broadcast and Postgres packets at the same revision", () => {
    const duplicate = roomRevision("game-a", "7", "move");
    const order = compareRoomRevision(CURRENT, duplicate!);
    expect(order).toBe("same");
    expect(shouldAcceptRoomRevision(order)).toBe(true);
    expect(shouldDeliverRoomRevision(order)).toBe(false);
  });

  it("redelivers the same version only for an explicit optimistic correction", () => {
    const duplicate = roomRevision("game-a", 7, "move");
    const order = compareRoomRevision(CURRENT, duplicate!);
    expect(shouldDeliverRoomRevision(order, true)).toBe(true);
  });

  it("never accepts an older server version, even for a forced correction", () => {
    const stale = roomRevision("game-a", 6, "move");
    const order = compareRoomRevision(CURRENT, stale!);
    expect(order).toBe("stale");
    expect(shouldAcceptRoomRevision(order)).toBe(false);
    expect(shouldDeliverRoomRevision(order, true)).toBe(false);
  });

  it("rejects equal-version packets with conflicting actions", () => {
    const conflicting = roomRevision("game-a", 7, "reset");
    const order = compareRoomRevision(CURRENT, conflicting!);
    expect(order).toBe("conflict");
    expect(shouldAcceptRoomRevision(order)).toBe(false);
    expect(shouldDeliverRoomRevision(order, true)).toBe(false);
  });
});
