import { describe, expect, it } from "vitest";

import { logicalPositionForDisplay } from "../src/components/game/XiangqiBoard";
import {
  applyMove,
  boardKey,
  chooseAIMove,
  createInitialState,
  generateLegalMoves,
  getGameStatus,
  isLegalMove,
  type GameState,
  type Move,
  type Position,
} from "../src/lib/xiangqi";

const OPENING_ROUTES = [
  { name: "Xe", source: { x: 0, y: 9 }, target: { x: 0, y: 8 } },
  { name: "Pháo", source: { x: 1, y: 7 }, target: { x: 2, y: 7 } },
  { name: "Mã", source: { x: 1, y: 9 }, target: { x: 0, y: 7 } },
  { name: "Tượng", source: { x: 2, y: 9 }, target: { x: 0, y: 7 } },
  { name: "Sĩ", source: { x: 3, y: 9 }, target: { x: 4, y: 8 } },
  { name: "Tướng", source: { x: 4, y: 9 }, target: { x: 4, y: 8 } },
  { name: "Tốt", source: { x: 0, y: 6 }, target: { x: 0, y: 5 } },
] as const;

function sameMove(a: Move | null, b: Move): boolean {
  return Boolean(
    a &&
      a.from.x === b.from.x &&
      a.from.y === b.from.y &&
      a.to.x === b.to.x &&
      a.to.y === b.to.y,
  );
}

function expectMove(moves: readonly Move[], from: Position, to: Position): Move {
  const move = moves.find(
    (candidate) =>
      candidate.from.x === from.x &&
      candidate.from.y === from.y &&
      candidate.to.x === to.x &&
      candidate.to.y === to.y,
  );
  expect(move).toBeDefined();
  return move as Move;
}

function expectConsistentState(state: GameState): void {
  expect(state.board).toHaveLength(10);
  expect(state.board.every((rank) => rank.length === 9)).toBe(true);
  expect(state.history).toHaveLength(state.ply);
  expect(getGameStatus(state).winner).toBeNull();
}

describe("campaign gameplay flow", () => {
  it.each(OPENING_ROUTES)(
    "routes source and target hitboxes through a legal $name move",
    ({ source, target }) => {
      for (const flipped of [false, true]) {
        // The mirror transform is its own inverse: this is the exact mapping
        // used by each board-square-hitbox before it calls GameApp.
        const displaySource = logicalPositionForDisplay(source, flipped);
        const clickedSource = logicalPositionForDisplay(displaySource, flipped);
        expect(clickedSource).toEqual(source);

        const game = createInitialState();
        const move = expectMove(generateLegalMoves(game, clickedSource), source, target);
        const displayTarget = logicalPositionForDisplay(target, flipped);
        const clickedTarget = logicalPositionForDisplay(displayTarget, flipped);
        expect(clickedTarget).toEqual(target);
        expect(move.to).toEqual(clickedTarget);

        const next = applyMove(game, move);
        expect(next.turn).toBe("black");
        expect(next.board[source.y][source.x]).toBeNull();
        expect(next.board[target.y][target.x]?.color).toBe("red");
      }
    },
  );

  it("selects a legal destination, applies it, and accepts a legal AI reply", () => {
    const initial = createInitialState();
    const initialKey = boardKey(initial);
    const redSource = { x: 0, y: 6 };
    const redTarget = { x: 0, y: 5 };

    const selectedMoves = generateLegalMoves(initial, redSource);
    expect(selectedMoves).toHaveLength(1);
    const redMove = expectMove(selectedMoves, redSource, redTarget);
    expect(isLegalMove(initial, redMove)).toBe(true);

    const afterRed = applyMove(initial, redMove);
    expect(afterRed.turn).toBe("black");
    expect(afterRed.ply).toBe(1);
    expect(afterRed.history[0]?.notation).toBe("Tốt 9 Tấn 1");
    expectConsistentState(afterRed);

    const reply = chooseAIMove(afterRed, 1, { seed: "gameplay-regression" });
    expect(reply.move).not.toBeNull();
    expect(
      generateLegalMoves(afterRed).some((candidate) => sameMove(reply.move, candidate)),
    ).toBe(true);

    const afterReply = applyMove(afterRed, reply.move as Move);
    expect(afterReply.turn).toBe("red");
    expect(afterReply.ply).toBe(2);
    expect(afterReply.history).toHaveLength(2);
    expectConsistentState(afterReply);

    // Applying moves must not mutate the source state used by reset/new-game logic.
    expect(boardKey(initial)).toBe(initialKey);
    expect(initial.ply).toBe(0);
    expect(initial.history).toHaveLength(0);
  });

  it("resets an in-progress match to a fresh canonical state", () => {
    const initial = createInitialState();
    const opening = expectMove(
      generateLegalMoves(initial, { x: 0, y: 6 }),
      { x: 0, y: 6 },
      { x: 0, y: 5 },
    );
    const inProgress = applyMove(initial, opening);
    const reset = createInitialState();

    expect(inProgress.ply).toBe(1);
    expect(reset).not.toBe(initial);
    expect(reset.board).not.toBe(initial.board);
    expect(boardKey(reset)).toBe(boardKey(initial));
    expect(reset.turn).toBe("red");
    expect(reset.ply).toBe(0);
    expect(reset.history).toHaveLength(0);
    expect(generateLegalMoves(reset)).toHaveLength(44);
  });

  it("routes a capture target, records the victim, then gates the completed turn", () => {
    const initial = createInitialState();
    // The opposing cannon at (1,2) is the single screen between Red's cannon
    // and Black's horse at (1,0).
    const capture = expectMove(
      generateLegalMoves(initial, { x: 1, y: 7 }),
      { x: 1, y: 7 },
      { x: 1, y: 0 },
    );
    const next = applyMove(initial, capture);

    expect(next.turn).toBe("black");
    expect(next.board[7][1]).toBeNull();
    expect(next.board[0][1]).toMatchObject({ color: "red", type: "cannon" });
    expect(next.history[0]?.captured).toMatchObject({ color: "black", type: "horse" });
    expect(next.history[0]?.notation).toBe("Pháo 8 Tấn 7");

    const staleRedMove = { from: { x: 0, y: 6 }, to: { x: 0, y: 5 } };
    expect(generateLegalMoves(next, staleRedMove.from)).toEqual([]);
    expect(isLegalMove(next, staleRedMove)).toBe(false);
    expect(() => applyMove(next, staleRedMove)).toThrow("It is black's turn");
  });
});

describe("room gameplay flow", () => {
  it("allows Black's logical move after Red's synchronized opening", () => {
    const initial = createInitialState();
    const redMove = expectMove(
      generateLegalMoves(initial, { x: 0, y: 6 }),
      { x: 0, y: 6 },
      { x: 0, y: 5 },
    );
    const synchronized = applyMove(initial, redMove);
    const blackSource = { x: 0, y: 3 };
    const blackTarget = { x: 0, y: 4 };
    const blackMove = expectMove(
      generateLegalMoves(synchronized, blackSource),
      blackSource,
      blackTarget,
    );

    const afterBlack = applyMove(synchronized, blackMove);
    expect(afterBlack.turn).toBe("red");
    expect(afterBlack.board[3][0]).toBeNull();
    expect(afterBlack.board[4][0]).toMatchObject({ color: "black", type: "soldier" });
    expect(afterBlack.history.at(-1)?.notation).toBe("Tốt 1 Tấn 1");
  });

  it("does not expose out-of-turn opponent pieces as selectable legal moves", () => {
    const initial = createInitialState();
    expect(generateLegalMoves(initial, { x: 0, y: 3 })).toEqual([]);
    expect(generateLegalMoves(initial, { x: 0, y: 6 })).not.toEqual([]);
  });
});
