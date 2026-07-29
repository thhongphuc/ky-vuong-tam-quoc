import { applyMove, getGameStatus } from "./engine";
import { formatVietnameseMoveCore } from "./notation-core";
import type { GameState, Move } from "./types";

export { vietnameseFileNumber } from "./notation-core";

export interface VietnameseNotationOptions {
  /** Appends "+" for check and "#" for mate. Defaults to false. */
  readonly includeCheckSuffix?: boolean;
}

/** Format e.g. "Pháo 2 Tấn 5" or "Xe 9 Bình 8". */
export function formatVietnameseMove(
  state: GameState,
  move: Move,
  options: VietnameseNotationOptions = {},
): string {
  let result = formatVietnameseMoveCore(state, move);

  if (options.includeCheckSuffix) {
    // Skip history notation inside this speculative move to avoid recursion.
    const next = applyMove(state, move, { recordNotation: false });
    const status = getGameStatus(next);
    if (status.phase === "checkmate" || status.phase === "general-captured") result += " #";
    else if (status.phase === "check") result += " +";
  }
  return result;
}
