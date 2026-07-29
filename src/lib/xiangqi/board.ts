import type {
  Board,
  Color,
  GameState,
  Piece,
  PieceType,
  Position,
} from "./types";

export const BOARD_FILES = 9;
export const BOARD_RANKS = 10;

export function oppositeColor(color: Color): Color {
  return color === "red" ? "black" : "red";
}

export function isInsideBoard(position: Position): boolean {
  return (
    Number.isInteger(position.x) &&
    Number.isInteger(position.y) &&
    position.x >= 0 &&
    position.x < BOARD_FILES &&
    position.y >= 0 &&
    position.y < BOARD_RANKS
  );
}

export function samePosition(a: Position, b: Position): boolean {
  return a.x === b.x && a.y === b.y;
}

export function createEmptyBoard(): Board {
  return Array.from({ length: BOARD_RANKS }, () =>
    Array.from({ length: BOARD_FILES }, () => null),
  );
}

export function cloneBoard(board: Board): Board {
  assertBoardShape(board);
  return board.map((rank) => rank.slice());
}

export function assertBoardShape(board: Board): void {
  if (
    board.length !== BOARD_RANKS ||
    board.some((rank) => rank.length !== BOARD_FILES)
  ) {
    throw new Error(`A Xiangqi board must be ${BOARD_FILES}x${BOARD_RANKS}.`);
  }
}

export function getPiece(board: Board, position: Position): Piece | null {
  if (!isInsideBoard(position)) return null;
  return board[position.y][position.x];
}

export function findGeneral(board: Board, color: Color): Position | null {
  for (let y = 0; y < BOARD_RANKS; y += 1) {
    for (let x = 0; x < BOARD_FILES; x += 1) {
      const piece = board[y][x];
      if (piece?.type === "general" && piece.color === color) return { x, y };
    }
  }
  return null;
}

export function isInPalace(position: Position, color: Color): boolean {
  if (position.x < 3 || position.x > 5) return false;
  return color === "red"
    ? position.y >= 7 && position.y <= 9
    : position.y >= 0 && position.y <= 2;
}

export function hasCrossedRiver(position: Position, color: Color): boolean {
  return color === "red" ? position.y <= 4 : position.y >= 5;
}

export function isOnOwnSideOfRiver(position: Position, color: Color): boolean {
  return color === "red" ? position.y >= 5 : position.y <= 4;
}

function put(
  board: Board,
  color: Color,
  type: PieceType,
  x: number,
  y: number,
  ordinal: number,
): void {
  board[y][x] = { color, type, id: `${color}-${type}-${ordinal}` };
}

function placeArmy(board: Board, color: Color): void {
  const homeY = color === "black" ? 0 : 9;
  const cannonY = color === "black" ? 2 : 7;
  const soldierY = color === "black" ? 3 : 6;
  const backRank: readonly PieceType[] = [
    "chariot",
    "horse",
    "elephant",
    "advisor",
    "general",
    "advisor",
    "elephant",
    "horse",
    "chariot",
  ];

  const counts = new Map<PieceType, number>();
  backRank.forEach((type, x) => {
    const ordinal = (counts.get(type) ?? 0) + 1;
    counts.set(type, ordinal);
    put(board, color, type, x, homeY, ordinal);
  });
  put(board, color, "cannon", 1, cannonY, 1);
  put(board, color, "cannon", 7, cannonY, 2);
  [0, 2, 4, 6, 8].forEach((x, index) =>
    put(board, color, "soldier", x, soldierY, index + 1),
  );
}

export function createInitialBoard(): Board {
  const board = createEmptyBoard();
  placeArmy(board, "black");
  placeArmy(board, "red");
  return board;
}

export function createInitialState(): GameState {
  return { board: createInitialBoard(), turn: "red", ply: 0, history: [] };
}

const PIECE_KEY: Record<PieceType, string> = {
  general: "g",
  advisor: "a",
  elephant: "e",
  horse: "h",
  chariot: "r",
  cannon: "c",
  soldier: "s",
};

/** Deterministic position key suitable for transposition tables (piece ids excluded). */
export function positionKey(board: Board, turn: Color): string {
  assertBoardShape(board);
  const ranks = board.map((rank) => {
    let empty = 0;
    let encoded = "";
    for (const piece of rank) {
      if (!piece) {
        empty += 1;
        continue;
      }
      if (empty > 0) {
        encoded += String(empty);
        empty = 0;
      }
      const symbol = PIECE_KEY[piece.type];
      encoded += piece.color === "red" ? symbol.toUpperCase() : symbol;
    }
    if (empty > 0) encoded += String(empty);
    return encoded;
  });
  return `${ranks.join("/")} ${turn === "red" ? "r" : "b"}`;
}

export function boardKey(state: Pick<GameState, "board" | "turn">): string {
  return positionKey(state.board, state.turn);
}

