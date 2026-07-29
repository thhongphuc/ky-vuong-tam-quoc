import { describe, expect, it } from "vitest";

import {
  claimLocalRoomSeat,
  connectionPrecedes,
} from "../src/hooks/useLocalRoom";

class MemoryRosterStorage {
  private readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

describe("local room roster", () => {
  it("assigns Red, Black, then spectator in joining order", () => {
    const storage = new MemoryRosterStorage();

    expect(claimLocalRoomSeat(storage, "abc123", "player-1")).toBe("red");
    expect(claimLocalRoomSeat(storage, "abc123", "player-2")).toBe("black");
    expect(claimLocalRoomSeat(storage, "abc123", "player-3")).toBe("spectator");
  });

  it("keeps both seats stable when a player reloads", () => {
    const storage = new MemoryRosterStorage();
    claimLocalRoomSeat(storage, "reload-room", "red-player");
    claimLocalRoomSeat(storage, "reload-room", "black-player");

    expect(claimLocalRoomSeat(storage, "reload-room", "black-player")).toBe("black");
    expect(claimLocalRoomSeat(storage, "reload-room", "red-player")).toBe("red");
  });

  it("isolates the roster of each invite link", () => {
    const storage = new MemoryRosterStorage();

    expect(claimLocalRoomSeat(storage, "room-a", "same-player")).toBe("red");
    expect(claimLocalRoomSeat(storage, "room-b", "same-player")).toBe("red");
    expect(claimLocalRoomSeat(storage, "room-a", "friend-a")).toBe("black");
    expect(claimLocalRoomSeat(storage, "room-b", "friend-b")).toBe("black");
  });
});

describe("cloned-tab identity ordering", () => {
  it("keeps the older connection and rotates the newer clone", () => {
    const older = { sender: "connection-a", startedAt: 100 };
    const newer = { sender: "connection-b", startedAt: 200 };

    expect(connectionPrecedes(older, newer)).toBe(true);
    expect(connectionPrecedes(newer, older)).toBe(false);
  });

  it("uses the connection id as a deterministic timestamp tie-breaker", () => {
    const first = { sender: "connection-a", startedAt: 100 };
    const second = { sender: "connection-b", startedAt: 100 };

    expect(connectionPrecedes(first, second)).toBe(true);
    expect(connectionPrecedes(second, first)).toBe(false);
  });
});
