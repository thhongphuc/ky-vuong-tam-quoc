import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import {
  XiangqiBoard,
  describeLegalMoveHint,
  logicalPositionForDisplay,
} from "../src/components/game/XiangqiBoard";
import {
  applyMove,
  createInitialState,
  generateLegalMoves,
  type Position,
} from "../src/lib/xiangqi";

interface HitboxCoordinates {
  readonly tag: string;
  readonly boardX: number;
  readonly boardY: number;
  readonly displayX: number;
  readonly displayY: number;
}

function hitboxes(markup: string): HitboxCoordinates[] {
  const tags = markup.match(/<button[^>]*class="board-square-hitbox"[^>]*>/g) ?? [];
  const coordinate = (tag: string, name: string): number => {
    const match = tag.match(new RegExp(`${name}="(\\d+)"`));
    if (!match) throw new Error(`Missing ${name} on board hitbox.`);
    return Number(match[1]);
  };
  return tags.map((tag) => ({
    tag,
    boardX: coordinate(tag, "data-board-x"),
    boardY: coordinate(tag, "data-board-y"),
    displayX: coordinate(tag, "data-display-x"),
    displayY: coordinate(tag, "data-display-y"),
  }));
}

function renderBoard(flipped = false, disabled = false): string {
  return renderToStaticMarkup(
    createElement(XiangqiBoard, {
      state: createInitialState(),
      selected: null,
      legalMoves: [],
      lastMove: null,
      flipped,
      disabled,
      onSquareClick: vi.fn(),
    }),
  );
}

describe("XiangqiBoard interaction layer", () => {
  it("maps visual coordinates back to logical coordinates when flipped", () => {
    expect(logicalPositionForDisplay({ x: 0, y: 0 }, false)).toEqual({ x: 0, y: 0 });
    expect(logicalPositionForDisplay({ x: 0, y: 0 }, true)).toEqual({ x: 8, y: 9 });
    expect(logicalPositionForDisplay({ x: 8, y: 9 }, true)).toEqual({ x: 0, y: 0 });

    const position: Position = { x: 2, y: 7 };
    expect(
      logicalPositionForDisplay(logicalPositionForDisplay(position, true), true),
    ).toEqual(position);
  });

  it("renders one stable click target for every board intersection", () => {
    const game = createInitialState();
    const selected = { x: 0, y: 6 };
    const markup = renderToStaticMarkup(
      createElement(XiangqiBoard, {
        state: game,
        selected,
        legalMoves: generateLegalMoves(game, selected),
        lastMove: null,
        onSquareClick: vi.fn(),
      }),
    );

    const squares = hitboxes(markup);
    expect(squares).toHaveLength(90);
    expect(markup.match(/<button/g)).toHaveLength(90);
    expect(markup.match(/class="target-slot/g)).toHaveLength(1);
    expect(markup).toContain("piece piece-red is-selected");
    expect(markup).toContain("aria-label=\"Đi đến cột 1, hàng 6\"");
    expect(markup).toContain("data-board-x=\"0\" data-board-y=\"0\"");
    expect(
      squares.find(({ boardX, boardY }) => boardX === 0 && boardY === 6)?.tag,
    ).toContain("aria-pressed=\"true\"");
    expect(
      squares.find(({ boardX, boardY }) => boardX === 0 && boardY === 6)?.tag,
    ).toContain("data-occupied=\"red\"");
    expect(
      squares.find(({ boardX, boardY }) => boardX === 0 && boardY === 5)?.tag,
    ).toContain("aria-label=\"Đi đến cột 1, hàng 6\"");
    expect(
      squares.find(({ boardX, boardY }) => boardX === 0 && boardY === 5)?.tag,
    ).toContain("data-legal-target=\"true\"");
  });

  it("distinguishes empty destinations from capturable pieces", () => {
    const game = createInitialState();
    const selected = { x: 1, y: 7 };
    const legalMoves = generateLegalMoves(game, selected);
    const markup = renderToStaticMarkup(
      createElement(XiangqiBoard, {
        state: game,
        selected,
        legalMoves,
        lastMove: null,
        onSquareClick: vi.fn(),
      }),
    );

    const captureMoves = legalMoves.filter(
      (move) => game.board[move.to.y][move.to.x] !== null,
    );
    expect(captureMoves).toHaveLength(1);
    expect(markup.match(/class=\"target-slot is-capture\"/g)).toHaveLength(1);
    expect(markup).toContain("aria-label=\"Ăn Đen Mã tại cột 2, hàng 1\"");
  });

  it("summarizes legal and capture counts for the status line", () => {
    const game = createInitialState();
    const selected = { x: 1, y: 7 };
    const legalMoves = generateLegalMoves(game, selected);
    const captureCount = legalMoves.filter(
      (move) => game.board[move.to.y][move.to.x] !== null,
    ).length;

    expect(describeLegalMoveHint(game, null, [])).toBe(
      "Chọn một quân để xem nước hợp lệ.",
    );
    expect(describeLegalMoveHint(game, selected, [])).toBe(
      "0 nước hợp lệ. Hãy chọn quân khác.",
    );
    expect(describeLegalMoveHint(game, selected, legalMoves)).toBe(
      `${legalMoves.length} nước hợp lệ · ${captureCount} nước ăn quân.`,
    );
  });

  it.each([false, true])(
    "covers every logical and visual square exactly once (flipped=%s)",
    (flipped) => {
      const squares = hitboxes(renderBoard(flipped));
      const logicalKeys = new Set(squares.map(({ boardX, boardY }) => `${boardX},${boardY}`));
      const displayKeys = new Set(
        squares.map(({ displayX, displayY }) => `${displayX},${displayY}`),
      );

      expect(logicalKeys.size).toBe(90);
      expect(displayKeys.size).toBe(90);
      for (const square of squares) {
        expect(square.boardX).toBe(flipped ? 8 - square.displayX : square.displayX);
        expect(square.boardY).toBe(flipped ? 9 - square.displayY : square.displayY);
      }
    },
  );

  it("keeps hit targets aligned with a board viewed from Black's side", () => {
    const markup = renderBoard(true);

    expect(markup).toContain(
      "data-board-x=\"8\" data-board-y=\"9\" data-display-x=\"0\" data-display-y=\"0\"",
    );
    expect(markup).toContain("aria-label=\"Đỏ Xe, cột 9, hàng 10\"");
  });

  it("routes Black's selected source and destination through flipped hitboxes", () => {
    const initial = createInitialState();
    const redMove = generateLegalMoves(initial, { x: 0, y: 6 }).find(
      ({ to }) => to.x === 0 && to.y === 5,
    );
    expect(redMove).toBeDefined();
    if (!redMove) throw new Error("Expected Red's opening soldier move.");
    const blackTurn = applyMove(initial, redMove);
    const selected = { x: 0, y: 3 };
    const markup = renderToStaticMarkup(
      createElement(XiangqiBoard, {
        state: blackTurn,
        selected,
        legalMoves: generateLegalMoves(blackTurn, selected),
        lastMove: redMove,
        flipped: true,
        onSquareClick: vi.fn(),
      }),
    );
    const squares = hitboxes(markup);
    const source = squares.find(({ boardX, boardY }) => boardX === 0 && boardY === 3);
    const target = squares.find(({ boardX, boardY }) => boardX === 0 && boardY === 4);

    expect(source).toMatchObject({ displayX: 8, displayY: 6 });
    expect(source?.tag).toContain("aria-pressed=\"true\"");
    expect(source?.tag).toContain("data-occupied=\"black\"");
    expect(target).toMatchObject({ displayX: 8, displayY: 5 });
    expect(target?.tag).toContain("aria-label=\"Đi đến cột 1, hàng 5\"");
  });

  it("exposes an occupied legal destination as one capture hitbox", () => {
    const game = createInitialState();
    const selected = { x: 1, y: 7 };
    const markup = renderToStaticMarkup(
      createElement(XiangqiBoard, {
        state: game,
        selected,
        legalMoves: generateLegalMoves(game, selected),
        lastMove: null,
        onSquareClick: vi.fn(),
      }),
    );
    const capture = hitboxes(markup).find(
      ({ boardX, boardY }) => boardX === 1 && boardY === 0,
    );

    expect(capture?.tag).toContain("data-occupied=\"black\"");
    expect(capture?.tag).toContain("data-legal-target=\"true\"");
    expect(capture?.tag).toContain("aria-label=\"Ăn Đen Mã tại cột 2, hàng 1\"");
    expect(markup).toContain("class=\"target-slot is-capture\"");
  });

  it("disables the entire interaction surface while AI is thinking or the game is over", () => {
    const squares = hitboxes(renderBoard(false, true));
    expect(squares).toHaveLength(90);
    expect(squares.every(({ tag }) => tag.includes(" disabled=\"\""))).toBe(true);
  });
});
