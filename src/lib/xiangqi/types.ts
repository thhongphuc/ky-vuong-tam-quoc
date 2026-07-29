/** The two sides in a Xiangqi game. Red starts and sits at rows 7-9. */
export type Color = "red" | "black";

export type PieceType =
  | "general"
  | "advisor"
  | "elephant"
  | "horse"
  | "chariot"
  | "cannon"
  | "soldier";

export interface Piece {
  readonly type: PieceType;
  readonly color: Color;
  /** Stable within a game; useful as a React key and for animation bookkeeping. */
  readonly id?: string;
}

/** x is a file (0-8), y is a rank (0-9). board is always indexed board[y][x]. */
export interface Position {
  readonly x: number;
  readonly y: number;
}

export interface Move {
  readonly from: Position;
  readonly to: Position;
}

export type Square = Piece | null;
export type Board = Square[][];

export interface MoveRecord {
  readonly move: Move;
  readonly piece: Piece;
  readonly captured: Piece | null;
  readonly notation?: string;
}

export interface GameState {
  readonly board: Board;
  readonly turn: Color;
  readonly ply: number;
  readonly history: readonly MoveRecord[];
}

export type GamePhase =
  | "ongoing"
  | "check"
  | "checkmate"
  | "stalemate"
  | "general-captured";

export interface GameStatus {
  readonly phase: GamePhase;
  readonly turn: Color;
  readonly inCheck: boolean;
  readonly winner: Color | null;
  readonly legalMoveCount: number;
}

export interface ApplyMoveOptions {
  /** Defaults to true. Disable only for trusted engine/search code. */
  readonly validate?: boolean;
  /** Add Vietnamese notation to the history item. Defaults to true. */
  readonly recordNotation?: boolean;
}

