import { describe, expect, it } from "vitest";

import {
  TranspositionTable,
  boardKey,
  chooseAIMove,
  createEmptyBoard,
  createInitialState,
  evaluatePosition,
  generateLegalMoves,
  type AILevel,
  type Board,
  type Color,
  type GameState,
  type Move,
  type PieceType,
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

function boardWithGenerals(): Board {
  const board = createEmptyBoard();
  put(board, "general", "black", 4, 0);
  put(board, "general", "red", 4, 9);
  put(board, "soldier", "red", 4, 5);
  return board;
}

function sameMove(a: Move | null, b: Move): boolean {
  return Boolean(
    a &&
      a.from.x === b.from.x &&
      a.from.y === b.from.y &&
      a.to.x === b.to.x &&
      a.to.y === b.to.y,
  );
}

function expectLegal(game: GameState, move: Move | null): void {
  expect(move).not.toBeNull();
  expect(generateLegalMoves(game).some((candidate) => sameMove(move, candidate))).toBe(true);
}

describe("Xiangqi AI evaluation", () => {
  it("scores a clear material advantage for the correct side", () => {
    const balanced = state(boardWithGenerals());
    const strongerBoard = boardWithGenerals();
    put(strongerBoard, "chariot", "red", 0, 7);
    const stronger = state(strongerBoard);

    expect(evaluatePosition(stronger, "red", 3)).toBeGreaterThan(
      evaluatePosition(balanced, "red", 3) + 700,
    );
    expect(evaluatePosition(stronger, "black", 3)).toBeLessThan(0);
  });
});

describe("Xiangqi AI personalities", () => {
  it("repeats Trương Phi's stochastic choice when given the same seed", () => {
    const game = createInitialState();
    const first = chooseAIMove(game, 1, { seed: "repeatable-match" });
    const second = chooseAIMove(game, 1, { seed: "repeatable-match" });

    expect(first.move).toEqual(second.move);
    expectLegal(game, first.move);
  });

  it("lets Quan Vũ greedily take a free high-value chariot", () => {
    const board = boardWithGenerals();
    put(board, "chariot", "red", 0, 7);
    put(board, "chariot", "black", 0, 2);
    const game = state(board);

    const result = chooseAIMove(game, 2, { seed: 1 });
    expect(result.move).toEqual({ from: { x: 0, y: 7 }, to: { x: 0, y: 2 } });
  });

  it("returns legal moves at every search level without mutating the position", () => {
    const game = createInitialState();
    const before = boardKey(game);

    for (const level of [3, 4, 5] as const satisfies readonly AILevel[]) {
      const result = chooseAIMove(game, level, {
        seed: 42,
        maxDepth: 2,
        timeBudgetMs: 40,
        nodeBudget: 180,
      });
      expectLegal(game, result.move);
    }

    expect(boardKey(game)).toBe(before);
    expect(game.history).toHaveLength(0);
  });

  it("finds an immediate general capture as a forced win", () => {
    const board = boardWithGenerals();
    put(board, "chariot", "red", 0, 0);
    const game = state(board);

    const result = chooseAIMove(game, 5, {
      maxDepth: 2,
      timeBudgetMs: Number.POSITIVE_INFINITY,
      nodeBudget: 20_000,
    });
    expect(result.move).toEqual({ from: { x: 0, y: 0 }, to: { x: 4, y: 0 } });
    expect(result.score).toBeGreaterThan(900_000);
  });
});

describe("Xiangqi AI search controls", () => {
  it("keeps a legal fallback when the browser time budget expires", () => {
    const game = createInitialState();
    let tick = 0;
    const result = chooseAIMove(game, 5, {
      maxDepth: 3,
      timeBudgetMs: 2,
      nodeBudget: 50_000,
      now: () => tick++,
    });

    expect(result.timedOut).toBe(true);
    expect(result.completedDepth).toBe(0);
    expectLegal(game, result.move);
  });

  it("can reuse a bounded transposition table between turns or analyses", () => {
    const board = boardWithGenerals();
    put(board, "horse", "red", 2, 7);
    put(board, "horse", "black", 6, 2);
    const game = state(board);
    const table = new TranspositionTable(512);

    chooseAIMove(game, 3, {
      maxDepth: 2,
      timeBudgetMs: Number.POSITIVE_INFINITY,
      nodeBudget: 20_000,
      transpositionTable: table,
    });

    expect(table.size).toBeGreaterThan(0);
    expect(table.size).toBeLessThanOrEqual(512);
  });
});
