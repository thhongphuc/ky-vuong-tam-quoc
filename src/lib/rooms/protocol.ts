import type { Move } from "@/lib/xiangqi";

const ROOM_TOKEN_PATTERN = /^[A-Za-z0-9_-]{24,128}$/;
export const PLAYER_NAME_MAX_LENGTH = 24;
export const ROOM_CHAT_MAX_LENGTH = 160;

/**
 * Normalize a display name at the API boundary. Names are deliberately kept
 * small because they are rendered in the room header and stored on every
 * membership row. Control characters are rejected so a name cannot smuggle
 * terminal/newline content into logs or accessibility labels.
 */
export function parsePlayerName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (/[\u0000-\u001f\u007f]/u.test(value)) return null;
  const normalized = value.trim().replace(/\s+/g, " ");
  if (!normalized || normalized.length > PLAYER_NAME_MAX_LENGTH) return null;
  return normalized;
}

export function parseRoomChatText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (/[\u0000-\u001f\u007f]/u.test(value)) return null;
  const normalized = value.trim().replace(/\s+/g, " ");
  if (!normalized || normalized.length > ROOM_CHAT_MAX_LENGTH) return null;
  return normalized;
}

export function isValidRoomToken(value: unknown): value is string {
  return typeof value === "string" && ROOM_TOKEN_PATTERN.test(value);
}

function isBoardCoordinate(value: unknown, maximum: number): value is number {
  return Number.isInteger(value) && Number(value) >= 0 && Number(value) <= maximum;
}

export function parseMove(value: unknown): Move | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as { from?: { x?: unknown; y?: unknown }; to?: { x?: unknown; y?: unknown } };
  if (
    !candidate.from ||
    !candidate.to ||
    !isBoardCoordinate(candidate.from.x, 8) ||
    !isBoardCoordinate(candidate.from.y, 9) ||
    !isBoardCoordinate(candidate.to.x, 8) ||
    !isBoardCoordinate(candidate.to.y, 9)
  ) {
    return null;
  }
  return {
    from: { x: Number(candidate.from.x), y: Number(candidate.from.y) },
    to: { x: Number(candidate.to.x), y: Number(candidate.to.y) },
  };
}

export function parseExpectedPly(value: unknown): number | null {
  return Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 10_000
    ? Number(value)
    : null;
}
