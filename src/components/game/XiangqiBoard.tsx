"use client";

import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import type { Color, GameState, Move, Piece, Position } from "@/lib/xiangqi";

const PIECE_GLYPHS: Readonly<Record<Color, Record<Piece["type"], string>>> = {
  red: {
    general: "帥",
    advisor: "仕",
    elephant: "相",
    horse: "傌",
    chariot: "俥",
    cannon: "炮",
    soldier: "兵",
  },
  black: {
    general: "將",
    advisor: "士",
    elephant: "象",
    horse: "馬",
    chariot: "車",
    cannon: "砲",
    soldier: "卒",
  },
};

const PIECE_NAMES: Readonly<Record<Piece["type"], string>> = {
  general: "Tướng",
  advisor: "Sĩ",
  elephant: "Tượng",
  horse: "Mã",
  chariot: "Xe",
  cannon: "Pháo",
  soldier: "Tốt",
};

const DISPLAY_SQUARES: readonly Position[] = Array.from(
  { length: 90 },
  (_, index) => ({ x: index % 9, y: Math.floor(index / 9) }),
);

interface BoardPlacementStyle extends CSSProperties {
  "--board-x": string;
  "--board-y": string;
}

function samePosition(a: Position | null, b: Position): boolean {
  return Boolean(a && a.x === b.x && a.y === b.y);
}

/** Convert a visual square to the engine's fixed red-at-the-bottom coordinates. */
export function logicalPositionForDisplay(
  displayPosition: Position,
  flipped: boolean,
): Position {
  return flipped
    ? { x: 8 - displayPosition.x, y: 9 - displayPosition.y }
    : displayPosition;
}

function placement(position: Position, flipped: boolean): BoardPlacementStyle {
  const x = flipped ? 8 - position.x : position.x;
  const y = flipped ? 9 - position.y : position.y;
  return {
    "--board-x": `${5 + x * 11.25}%`,
    "--board-y": `${5 + y * 10}%`,
  };
}

function drawBoard(canvas: HTMLCanvasElement): void {
  const rect = canvas.getBoundingClientRect();
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(rect.width * ratio);
  canvas.height = Math.round(rect.height * ratio);
  const context = canvas.getContext("2d");
  if (!context) return;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, rect.width, rect.height);

  const left = rect.width * 0.05;
  const right = rect.width * 0.95;
  const top = rect.height * 0.05;
  const bottom = rect.height * 0.95;
  const cellX = (right - left) / 8;
  const cellY = (bottom - top) / 9;

  context.strokeStyle = "rgba(67, 35, 18, 0.82)";
  context.lineWidth = Math.max(1, rect.width / 430);
  context.lineCap = "round";

  for (let rank = 0; rank < 10; rank += 1) {
    const y = top + rank * cellY;
    context.beginPath();
    context.moveTo(left, y);
    context.lineTo(right, y);
    context.stroke();
  }

  for (let file = 0; file < 9; file += 1) {
    const x = left + file * cellX;
    context.beginPath();
    context.moveTo(x, top);
    if (file === 0 || file === 8) {
      context.lineTo(x, bottom);
    } else {
      context.lineTo(x, top + 4 * cellY);
      context.moveTo(x, top + 5 * cellY);
      context.lineTo(x, bottom);
    }
    context.stroke();
  }

  const palaceLines: readonly [number, number, number, number][] = [
    [3, 0, 5, 2],
    [5, 0, 3, 2],
    [3, 7, 5, 9],
    [5, 7, 3, 9],
  ];
  palaceLines.forEach(([x1, y1, x2, y2]) => {
    context.beginPath();
    context.moveTo(left + x1 * cellX, top + y1 * cellY);
    context.lineTo(left + x2 * cellX, top + y2 * cellY);
    context.stroke();
  });

  context.fillStyle = "rgba(76, 36, 18, 0.7)";
  context.font = `600 ${Math.max(13, rect.width * 0.034)}px "Times New Roman", serif`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText("SỞ HÀ", left + cellX * 2, top + cellY * 4.5);
  context.fillText("HÁN GIỚI", left + cellX * 6, top + cellY * 4.5);

  const markerSquares: readonly Position[] = [
    { x: 1, y: 2 },
    { x: 7, y: 2 },
    { x: 0, y: 3 },
    { x: 2, y: 3 },
    { x: 4, y: 3 },
    { x: 6, y: 3 },
    { x: 8, y: 3 },
    { x: 0, y: 6 },
    { x: 2, y: 6 },
    { x: 4, y: 6 },
    { x: 6, y: 6 },
    { x: 8, y: 6 },
    { x: 1, y: 7 },
    { x: 7, y: 7 },
  ];
  const tick = Math.max(3, rect.width * 0.009);
  const gap = Math.max(3, rect.width * 0.009);
  markerSquares.forEach(({ x: file, y: rank }) => {
    const x = left + file * cellX;
    const y = top + rank * cellY;
    const sides = [
      { sx: -1, sy: -1 },
      { sx: 1, sy: -1 },
      { sx: -1, sy: 1 },
      { sx: 1, sy: 1 },
    ];
    sides.forEach(({ sx, sy }) => {
      if ((file === 0 && sx < 0) || (file === 8 && sx > 0)) return;
      context.beginPath();
      context.moveTo(x + sx * gap, y + sy * (gap + tick));
      context.lineTo(x + sx * gap, y + sy * gap);
      context.lineTo(x + sx * (gap + tick), y + sy * gap);
      context.stroke();
    });
  });

  canvas.parentElement?.setAttribute("data-canvas-ready", "true");
}

export interface XiangqiBoardProps {
  readonly state: GameState;
  readonly selected: Position | null;
  readonly legalMoves: readonly Move[];
  readonly lastMove: Move | null;
  readonly flipped?: boolean;
  readonly disabled?: boolean;
  readonly captureAt?: Position | null;
  readonly onSquareClick: (position: Position) => void;
}

/** Summarize the visible legal-move markers for sighted and screen-reader users. */
export function describeLegalMoveHint(
  state: Pick<GameState, "board">,
  selected: Position | null,
  legalMoves: readonly Move[],
): string {
  if (!selected) return "Chọn một quân để xem nước hợp lệ.";
  if (legalMoves.length === 0) return "0 nước hợp lệ. Hãy chọn quân khác.";

  const captureCount = legalMoves.reduce(
    (count, move) => count + (state.board[move.to.y]?.[move.to.x] ? 1 : 0),
    0,
  );
  return `${legalMoves.length} nước hợp lệ · ${captureCount} nước ăn quân.`;
}

export const XiangqiBoard = memo(function XiangqiBoard({
  state,
  selected,
  legalMoves,
  lastMove,
  flipped = false,
  disabled = false,
  captureAt,
  onSquareClick,
}: XiangqiBoardProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hovered, setHovered] = useState<Position | null>(null);
  const pieces = useMemo(
    () =>
      state.board.flatMap((rank, y) =>
        rank.flatMap((piece, x) => (piece ? [{ piece, position: { x, y } }] : [])),
      ),
    [state.board],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const redraw = () => drawBoard(canvas);
    redraw();
    const observer = new ResizeObserver(redraw);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      className={`xiangqi-board${disabled ? " is-disabled" : ""}`}
      aria-label="Bàn Cờ Tướng 9 cột 10 hàng"
    >
      <canvas ref={canvasRef} className="board-canvas" aria-hidden="true" />

      {lastMove ? (
        <>
          <span className="square-mark last-move" style={placement(lastMove.from, flipped)} />
          <span className="square-mark last-move" style={placement(lastMove.to, flipped)} />
        </>
      ) : null}

      {legalMoves.map((move) => {
        const target = state.board[move.to.y][move.to.x];
        return (
          <div
            className={`target-slot${target ? " is-capture" : ""}`}
            style={placement(move.to, flipped)}
            key={`${move.to.x}-${move.to.y}`}
            aria-hidden="true"
          >
            <span />
          </div>
        );
      })}

      {pieces.map(({ piece, position }) => (
        <div
          className="piece-slot"
          style={placement(position, flipped)}
          key={piece.id ?? `${piece.color}-${piece.type}-${position.x}-${position.y}`}
        >
          <div
            className={`piece piece-${piece.color}${samePosition(selected, position) ? " is-selected" : ""}`}
            aria-hidden="true"
            style={
              !disabled &&
              samePosition(hovered, position) &&
              !samePosition(selected, position)
                ? { filter: "brightness(1.08)", scale: "1.05" }
                : undefined
            }
          >
            <span aria-hidden="true">{PIECE_GLYPHS[piece.color][piece.type]}</span>
          </div>
        </div>
      ))}

      {captureAt ? (
        <div className="capture-burst" style={placement(captureAt, flipped)} aria-hidden="true">
          {Array.from({ length: 8 }, (_, index) => (
            <i key={index} style={{ "--particle-index": index } as CSSProperties} />
          ))}
        </div>
      ) : null}

      {DISPLAY_SQUARES.map((displayPosition) => {
        const position = logicalPositionForDisplay(displayPosition, flipped);
        const piece = state.board[position.y][position.x];
        const isLegalTarget = legalMoves.some((move) => samePosition(move.to, position));
        const coordinate = `cột ${position.x + 1}, hàng ${position.y + 1}`;
        const label = isLegalTarget
          ? piece
            ? `Ăn ${piece.color === "red" ? "Đỏ" : "Đen"} ${PIECE_NAMES[piece.type]} tại ${coordinate}`
            : `Đi đến ${coordinate}`
          : piece
            ? `${piece.color === "red" ? "Đỏ" : "Đen"} ${PIECE_NAMES[piece.type]}, ${coordinate}`
            : `Ô trống, ${coordinate}`;

        return (
          <button
            type="button"
            className="board-square-hitbox"
            key={`${displayPosition.x}-${displayPosition.y}`}
            data-board-x={position.x}
            data-board-y={position.y}
            data-display-x={displayPosition.x}
            data-display-y={displayPosition.y}
            data-occupied={piece ? piece.color : undefined}
            data-legal-target={isLegalTarget ? "true" : undefined}
            aria-label={label}
            aria-pressed={samePosition(selected, position)}
            disabled={disabled}
            onClick={() => onSquareClick(position)}
            onPointerEnter={() => {
              if (!disabled) setHovered(position);
            }}
            onPointerLeave={() => {
              setHovered((current) => (samePosition(current, position) ? null : current));
            }}
            onFocus={() => {
              if (!disabled) setHovered(position);
            }}
            onBlur={() => {
              setHovered((current) => (samePosition(current, position) ? null : current));
            }}
            style={{
              position: "absolute",
              left: `${5 + displayPosition.x * 11.25}%`,
              top: `${5 + displayPosition.y * 10}%`,
              zIndex: 11,
              width: "10.6%",
              aspectRatio: "1",
              padding: 0,
              border: 0,
              borderRadius: "50%",
              appearance: "none",
              background: "transparent",
              cursor: disabled ? "default" : "pointer",
              touchAction: "manipulation",
              transform: "translate(-50%, -50%)",
            }}
          />
        );
      })}
    </div>
  );
});
