import type { OnlineRoomAction } from "@/lib/rooms/types";

export interface RoomRevision {
  readonly gameId: string;
  readonly version: number;
  readonly lastAction: OnlineRoomAction;
}

export type RoomRevisionOrder = "new-game" | "newer" | "same" | "conflict" | "stale";

/** Convert Postgres bigint values (number or string) into a safe room cursor. */
export function roomRevision(
  gameId: string,
  version: number | string,
  lastAction: OnlineRoomAction,
): RoomRevision | null {
  const normalizedVersion = Number(version);
  if (!gameId || !Number.isSafeInteger(normalizedVersion) || normalizedVersion < 0) return null;
  return { gameId, version: normalizedVersion, lastAction };
}

/**
 * Compare authoritative snapshots without looking at game ply.
 *
 * A reset legitimately lowers ply to zero, while the database version always
 * increases. Equal versions with different actions violate that invariant and
 * are ignored instead of guessing which packet happened last.
 */
export function compareRoomRevision(
  current: RoomRevision | null,
  incoming: RoomRevision,
): RoomRevisionOrder {
  if (!current || current.gameId !== incoming.gameId) return "new-game";
  if (incoming.version > current.version) return "newer";
  if (incoming.version < current.version) return "stale";
  return incoming.lastAction === current.lastAction ? "same" : "conflict";
}

export function shouldAcceptRoomRevision(order: RoomRevisionOrder): boolean {
  return order !== "stale" && order !== "conflict";
}

export function shouldDeliverRoomRevision(
  order: RoomRevisionOrder,
  forceSameVersion = false,
): boolean {
  return order === "new-game" ||
    order === "newer" ||
    (order === "same" && forceSameVersion);
}
