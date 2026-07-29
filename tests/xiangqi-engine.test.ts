import { describe, expect, it } from "vitest";

import {
  applyMove,
  boardKey,
  createEmptyBoard,
  createInitialState,
  formatVietnameseMove,
  generateLegalMoves,
  generatePseudoLegalMoves,
  generatePseudoLegalMovesForPiece,
  getGameStatus,
  isInCheck,
  isLegalMove,
  positionKey,
  tryApplyMove,
  vietnameseFileNumber,
  type Board,
  type Color,
  type GameState,
  type Move,
  type PieceType,
  type Position,
} from "../src/lib/xiangqi";

function put(
  board: Board,
  type: PieceType,
  color: Color,
  x: number,
  y: number,
): void {
  board[y][x] = { type, color };
}

function state(board: Board, turn: Color = "red"): GameState {
  return { board, turn, ply: 0, history: [] };
}

function keys(moves: Move[]): string[] {
  return moves.map(({ to }) => `${to.x},${to.y}`).sort();
}

function hasDestination(moves: Move[], to: Position): boolean {
  return moves.some((move) => move.to.x === to.x && move.to.y === to.y);
}

function boardWithGenerals(): Board {
  const board = createEmptyBoard();
  put(board, "general", "black", 4, 0);
  put(board, "general", "red", 4, 9);
  put(board, "soldier", "red", 4, 5); // Prevent an incidental flying-general check.
  return board;
}

function perft(game: GameState, depth: number): number {
  if (depth === 0) return 1;
  let nodes = 0;
  for (const move of generateLegalMoves(game)) {
    nodes += perft(
      applyMove(game, move, { validate: false, recordNotation: false }),
      depth - 1,
    );
  }
  return nodes;
}

describe("board setup and keys", () => {
  it("creates the canonical 9x10 starting position with red to move", () => {
    const initial = createInitialState();
    expect(initial.board).toHaveLength(10);
    expect(initial.board.every((rank) => rank.length === 9)).toBe(true);
    expect(initial.board.flat().filter(Boolean)).toHaveLength(32);
    expect(initial.board[9][4]).toMatchObject({ type: "general", color: "red" });
    expect(initial.board[0][4]).toMatchObject({ type: "general", color: "black" });
    expect(initial.turn).toBe("red");
    expect(generateLegalMoves(initial)).toHaveLength(44);
  });

  it("matches the canonical opening move tree through two plies", () => {
    expect(perft(createInitialState(), 2)).toBe(1_920);
  });

  it("uses a stable FEN-like key and ignores presentation ids", () => {
    const first = createInitialState();
    const second = createInitialState();
    second.board[9][0] = { type: "chariot", color: "red", id: "other-id" };
    expect(boardKey(first)).toBe(boardKey(second));
    expect(positionKey(first.board, "black")).not.toBe(boardKey(first));
  });
});

describe("piece movement rules", () => {
  it("lets a chariot slide orthogonally, stopping at the first piece", () => {
    const board = createEmptyBoard();
    put(board, "chariot", "red", 4, 4);
    put(board, "soldier", "red", 4, 2);
    put(board, "soldier", "black", 7, 4);
    const moves = generatePseudoLegalMovesForPiece(board, { x: 4, y: 4 });

    expect(hasDestination(moves, { x: 4, y: 3 })).toBe(true);
    expect(hasDestination(moves, { x: 4, y: 2 })).toBe(false);
    expect(hasDestination(moves, { x: 7, y: 4 })).toBe(true);
    expect(hasDestination(moves, { x: 8, y: 4 })).toBe(false);
  });

  it("requires exactly one cannon screen for a capture", () => {
    const board = createEmptyBoard();
    put(board, "cannon", "red", 4, 7);
    put(board, "soldier", "red", 4, 5); // screen
    put(board, "horse", "black", 4, 2); // capturable target
    put(board, "chariot", "black", 4, 0); // hidden behind target
    const moves = generatePseudoLegalMovesForPiece(board, { x: 4, y: 7 });

    expect(hasDestination(moves, { x: 4, y: 6 })).toBe(true);
    expect(hasDestination(moves, { x: 4, y: 4 })).toBe(false);
    expect(hasDestination(moves, { x: 4, y: 2 })).toBe(true);
    expect(hasDestination(moves, { x: 4, y: 0 })).toBe(false);
  });

  it("blocks both horse moves that share the same horse-leg square", () => {
    const board = createEmptyBoard();
    put(board, "horse", "red", 4, 4);
    expect(generatePseudoLegalMovesForPiece(board, { x: 4, y: 4 })).toHaveLength(8);

    put(board, "soldier", "red", 5, 4);
    const blocked = generatePseudoLegalMovesForPiece(board, { x: 4, y: 4 });
    expect(blocked).toHaveLength(6);
    expect(hasDestination(blocked, { x: 6, y: 3 })).toBe(false);
    expect(hasDestination(blocked, { x: 6, y: 5 })).toBe(false);
  });

  it("blocks an elephant eye and never lets an elephant cross the river", () => {
    const board = createEmptyBoard();
    put(board, "elephant", "red", 4, 5);
    put(board, "soldier", "red", 5, 6);
    const moves = generatePseudoLegalMovesForPiece(board, { x: 4, y: 5 });

    expect(keys(moves)).toEqual(["2,7"]);
    expect(hasDestination(moves, { x: 2, y: 3 })).toBe(false);
    expect(hasDestination(moves, { x: 6, y: 3 })).toBe(false);
    expect(hasDestination(moves, { x: 6, y: 7 })).toBe(false);
  });

  it("keeps advisors and normal general steps inside their own palace", () => {
    const board = createEmptyBoard();
    put(board, "advisor", "red", 4, 8);
    put(board, "general", "red", 3, 9);
    expect(keys(generatePseudoLegalMovesForPiece(board, { x: 4, y: 8 }))).toEqual([
      "3,7",
      "5,7",
      "5,9",
    ]);
    expect(keys(generatePseudoLegalMovesForPiece(board, { x: 3, y: 9 }))).toEqual([
      "3,8",
      "4,9",
    ]);
  });

  it("allows a general to capture the opposing general on an open file", () => {
    const board = createEmptyBoard();
    put(board, "general", "black", 4, 0);
    put(board, "general", "red", 4, 9);
    const moves = generatePseudoLegalMovesForPiece(board, { x: 4, y: 9 });
    expect(hasDestination(moves, { x: 4, y: 0 })).toBe(true);

    put(board, "soldier", "red", 4, 5);
    expect(
      hasDestination(generatePseudoLegalMovesForPiece(board, { x: 4, y: 9 }), {
        x: 4,
        y: 0,
      }),
    ).toBe(false);
  });

  it("moves soldiers forward, then sideways only after crossing the river", () => {
    const board = createEmptyBoard();
    put(board, "soldier", "red", 4, 5);
    expect(keys(generatePseudoLegalMovesForPiece(board, { x: 4, y: 5 }))).toEqual([
      "4,4",
    ]);

    board[5][4] = null;
    put(board, "soldier", "red", 4, 4);
    expect(keys(generatePseudoLegalMovesForPiece(board, { x: 4, y: 4 }))).toEqual([
      "3,4",
      "4,3",
      "5,4",
    ]);

    board[4][4] = null;
    put(board, "soldier", "black", 4, 5);
    expect(keys(generatePseudoLegalMovesForPiece(board, { x: 4, y: 5 }))).toEqual([
      "3,5",
      "4,6",
      "5,5",
    ]);
  });
});

describe("legal move filtering and checks", () => {
  it("rejects a move that exposes the two generals to each other", () => {
    const board = createEmptyBoard();
    put(board, "general", "black", 4, 0);
    put(board, "general", "red", 4, 9);
    put(board, "chariot", "red", 4, 5);
    const game = state(board);
    const exposeFile = { from: { x: 4, y: 5 }, to: { x: 5, y: 5 } };

    expect(hasDestination(generatePseudoLegalMoves(game, exposeFile.from), exposeFile.to)).toBe(
      true,
    );
    expect(isLegalMove(game, exposeFile)).toBe(false);
    expect(hasDestination(generateLegalMoves(game, exposeFile.from), exposeFile.to)).toBe(false);
  });

  it("detects checks from sliding and jumping pieces", () => {
    const rookBoard = boardWithGenerals();
    put(rookBoard, "chariot", "red", 0, 0);
    expect(isInCheck(state(rookBoard, "black"), "black")).toBe(true);

    const horseBoard = boardWithGenerals();
    put(horseBoard, "horse", "red", 3, 2);
    expect(isInCheck(state(horseBoard, "black"), "black")).toBe(true);
    put(horseBoard, "soldier", "black", 3, 1); // blocks the horse leg
    expect(isInCheck(state(horseBoard, "black"), "black")).toBe(false);
  });

  it("classifies checkmate", () => {
    const board = createEmptyBoard();
    put(board, "general", "black", 4, 0);
    put(board, "general", "red", 4, 9);
    put(board, "chariot", "red", 4, 1);
    put(board, "soldier", "red", 3, 1);
    put(board, "soldier", "red", 5, 1);
    const status = getGameStatus(state(board, "black"));

    expect(status).toMatchObject({
      phase: "checkmate",
      inCheck: true,
      winner: "red",
      legalMoveCount: 0,
    });
  });

  it("classifies stalemate as a loss for the side with no legal move", () => {
    const board = createEmptyBoard();
    put(board, "general", "black", 4, 0);
    put(board, "general", "red", 4, 9);
    put(board, "soldier", "red", 3, 1);
    put(board, "soldier", "red", 4, 2);
    put(board, "soldier", "red", 5, 1);
    const status = getGameStatus(state(board, "black"));

    expect(status).toMatchObject({
      phase: "stalemate",
      inCheck: false,
      winner: "red",
      legalMoveCount: 0,
    });
  });

  it("supports the UI's captured-general terminal state", () => {
    const board = createEmptyBoard();
    put(board, "general", "black", 4, 0);
    put(board, "chariot", "red", 4, 1);
    put(board, "general", "red", 4, 9);
    const after = applyMove(state(board), {
      from: { x: 4, y: 1 },
      to: { x: 4, y: 0 },
    });

    expect(getGameStatus(after)).toMatchObject({
      phase: "general-captured",
      winner: "red",
      legalMoveCount: 0,
    });
  });
});

describe("state transitions and Vietnamese notation", () => {
  it("applies a legal move immutably and records captures", () => {
    const board = boardWithGenerals();
    put(board, "chariot", "red", 0, 9);
    put(board, "horse", "black", 0, 7);
    const before = state(board);
    const after = applyMove(before, { from: { x: 0, y: 9 }, to: { x: 0, y: 7 } });

    expect(before.board[9][0]?.type).toBe("chariot");
    expect(before.board[7][0]?.type).toBe("horse");
    expect(after.board[9][0]).toBeNull();
    expect(after.board[7][0]).toMatchObject({ type: "chariot", color: "red" });
    expect(after.turn).toBe("black");
    expect(after.ply).toBe(1);
    expect(after.history[0]).toMatchObject({
      captured: { type: "horse", color: "black" },
      notation: "Xe 9 Tấn 2",
    });
  });

  it("throws for illegal moves and offers a null-returning UI helper", () => {
    const initial = createInitialState();
    const illegal = { from: { x: 0, y: 9 }, to: { x: 1, y: 8 } };
    expect(() => applyMove(initial, illegal)).toThrow("Illegal Xiangqi move");
    expect(tryApplyMove(initial, illegal)).toBeNull();
  });

  it("uses player-relative file numbers and standard action words", () => {
    expect(vietnameseFileNumber("red", 7)).toBe(2);
    expect(vietnameseFileNumber("black", 7)).toBe(8);

    const board = boardWithGenerals();
    put(board, "cannon", "red", 7, 7);
    put(board, "chariot", "red", 0, 8);
    const game = state(board);
    expect(
      formatVietnameseMove(game, { from: { x: 7, y: 7 }, to: { x: 7, y: 2 } }),
    ).toBe("Pháo 2 Tấn 5");
    expect(
      formatVietnameseMove(game, { from: { x: 0, y: 8 }, to: { x: 1, y: 8 } }),
    ).toBe("Xe 9 Bình 8");
  });

  it("disambiguates same-file pieces as front and rear", () => {
    const board = boardWithGenerals();
    put(board, "chariot", "red", 0, 4);
    put(board, "chariot", "red", 0, 7);
    const game = state(board);
    expect(
      formatVietnameseMove(game, { from: { x: 0, y: 4 }, to: { x: 1, y: 4 } }),
    ).toBe("Xe trước Bình 8");
    expect(
      formatVietnameseMove(game, { from: { x: 0, y: 7 }, to: { x: 1, y: 7 } }),
    ).toBe("Xe sau Bình 8");
  });
});
