import { BOARD_FILES, BOARD_RANKS, getPiece } from "./board";
import type { Color, GameState, Move, Piece, Position } from "./types";

const PIECE_NAMES: Record<Color, Record<Piece["type"], string>> = {
  red: {
    general: "Soái",
    advisor: "Sĩ",
    elephant: "Tượng",
    horse: "Mã",
    chariot: "Xe",
    cannon: "Pháo",
    soldier: "Tốt",
  },
  black: {
    general: "Tướng",
    advisor: "Sĩ",
    elephant: "Tượng",
    horse: "Mã",
    chariot: "Xe",
    cannon: "Pháo",
    soldier: "Tốt",
  },
};

/** Files are numbered from each player's right: red 9..1, black 1..9. */
export function vietnameseFileNumber(color: Color, x: number): number {
  if (!Number.isInteger(x) || x < 0 || x >= BOARD_FILES) {
    throw new Error("File must be between 0 and 8.");
  }
  return color === "red" ? BOARD_FILES - x : x + 1;
}

function frontOrder(color: Color, positions: Position[]): Position[] {
  return positions.sort((a, b) =>
    color === "red" ? a.y - b.y : b.y - a.y,
  );
}

function originDescriptor(state: GameState, from: Position, piece: Piece): string {
  const sameFile: Position[] = [];
  for (let y = 0; y < BOARD_RANKS; y += 1) {
    const candidate = state.board[y][from.x];
    if (candidate?.color === piece.color && candidate.type === piece.type) {
      sameFile.push({ x: from.x, y });
    }
  }
  if (sameFile.length <= 1) {
    return `${PIECE_NAMES[piece.color][piece.type]} ${vietnameseFileNumber(piece.color, from.x)}`;
  }

  const ordered = frontOrder(piece.color, sameFile);
  const index = ordered.findIndex((position) => position.y === from.y);
  let qualifier: string;
  if (ordered.length === 2) qualifier = index === 0 ? "trước" : "sau";
  else if (ordered.length === 3) qualifier = ["trước", "giữa", "sau"][index];
  else qualifier = `thứ ${index + 1}`;
  return `${PIECE_NAMES[piece.color][piece.type]} ${qualifier}`;
}

/** Internal base formatter shared by the engine and the annotated formatter. */
export function formatVietnameseMoveCore(state: GameState, move: Move): string {
  const piece = getPiece(state.board, move.from);
  if (!piece) throw new Error("Cannot format a move from an empty square.");
  if (piece.color !== state.turn) throw new Error("Cannot format an out-of-turn move.");

  const dy = move.to.y - move.from.y;
  const forwardDelta = piece.color === "red" ? -dy : dy;
  const verb = dy === 0 ? "Bình" : forwardDelta > 0 ? "Tấn" : "Thoái";
  const diagonalPiece =
    piece.type === "horse" || piece.type === "elephant" || piece.type === "advisor";
  const amount =
    verb === "Bình" || diagonalPiece
      ? vietnameseFileNumber(piece.color, move.to.x)
      : Math.abs(dy);
  return `${originDescriptor(state, move.from, piece)} ${verb} ${amount}`;
}

