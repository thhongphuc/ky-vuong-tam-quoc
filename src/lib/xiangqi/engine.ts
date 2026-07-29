import {
  BOARD_FILES,
  BOARD_RANKS,
  assertBoardShape,
  cloneBoard,
  findGeneral,
  getPiece,
  hasCrossedRiver,
  isInPalace,
  isInsideBoard,
  isOnOwnSideOfRiver,
  oppositeColor,
  samePosition,
} from "./board";
import type {
  ApplyMoveOptions,
  Board,
  Color,
  GameState,
  GameStatus,
  Move,
  Piece,
  Position,
} from "./types";
import { formatVietnameseMoveCore } from "./notation-core";

const ORTHOGONAL_DIRECTIONS: readonly Position[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
];

const ADVISOR_DIRECTIONS: readonly Position[] = [
  { x: 1, y: 1 },
  { x: 1, y: -1 },
  { x: -1, y: 1 },
  { x: -1, y: -1 },
];

const HORSE_STEPS: readonly { delta: Position; leg: Position }[] = [
  { delta: { x: 2, y: 1 }, leg: { x: 1, y: 0 } },
  { delta: { x: 2, y: -1 }, leg: { x: 1, y: 0 } },
  { delta: { x: -2, y: 1 }, leg: { x: -1, y: 0 } },
  { delta: { x: -2, y: -1 }, leg: { x: -1, y: 0 } },
  { delta: { x: 1, y: 2 }, leg: { x: 0, y: 1 } },
  { delta: { x: -1, y: 2 }, leg: { x: 0, y: 1 } },
  { delta: { x: 1, y: -2 }, leg: { x: 0, y: -1 } },
  { delta: { x: -1, y: -2 }, leg: { x: 0, y: -1 } },
];

const ELEPHANT_STEPS: readonly { delta: Position; eye: Position }[] = [
  { delta: { x: 2, y: 2 }, eye: { x: 1, y: 1 } },
  { delta: { x: 2, y: -2 }, eye: { x: 1, y: -1 } },
  { delta: { x: -2, y: 2 }, eye: { x: -1, y: 1 } },
  { delta: { x: -2, y: -2 }, eye: { x: -1, y: -1 } },
];

function add(a: Position, b: Position): Position {
  return { x: a.x + b.x, y: a.y + b.y };
}

function canLand(board: Board, color: Color, to: Position): boolean {
  if (!isInsideBoard(to)) return false;
  return board[to.y][to.x]?.color !== color;
}

function pushIfLandable(
  moves: Move[],
  board: Board,
  piece: Piece,
  from: Position,
  to: Position,
): void {
  if (canLand(board, piece.color, to)) moves.push({ from, to });
}

function generateChariotMoves(board: Board, piece: Piece, from: Position): Move[] {
  const moves: Move[] = [];
  for (const direction of ORTHOGONAL_DIRECTIONS) {
    let to = add(from, direction);
    while (isInsideBoard(to)) {
      const target = board[to.y][to.x];
      if (!target) {
        moves.push({ from, to });
      } else {
        if (target.color !== piece.color) moves.push({ from, to });
        break;
      }
      to = add(to, direction);
    }
  }
  return moves;
}

function generateCannonMoves(board: Board, piece: Piece, from: Position): Move[] {
  const moves: Move[] = [];
  for (const direction of ORTHOGONAL_DIRECTIONS) {
    let to = add(from, direction);
    let foundScreen = false;
    while (isInsideBoard(to)) {
      const target = board[to.y][to.x];
      if (!foundScreen) {
        if (!target) moves.push({ from, to });
        else foundScreen = true;
      } else if (target) {
        if (target.color !== piece.color) moves.push({ from, to });
        break;
      }
      to = add(to, direction);
    }
  }
  return moves;
}

function generateHorseMoves(board: Board, piece: Piece, from: Position): Move[] {
  const moves: Move[] = [];
  for (const { delta, leg } of HORSE_STEPS) {
    const legPosition = add(from, leg);
    if (getPiece(board, legPosition)) continue;
    pushIfLandable(moves, board, piece, from, add(from, delta));
  }
  return moves;
}

function generateElephantMoves(board: Board, piece: Piece, from: Position): Move[] {
  const moves: Move[] = [];
  for (const { delta, eye } of ELEPHANT_STEPS) {
    const to = add(from, delta);
    if (!isInsideBoard(to) || !isOnOwnSideOfRiver(to, piece.color)) continue;
    if (getPiece(board, add(from, eye))) continue;
    pushIfLandable(moves, board, piece, from, to);
  }
  return moves;
}

function generateAdvisorMoves(board: Board, piece: Piece, from: Position): Move[] {
  const moves: Move[] = [];
  for (const direction of ADVISOR_DIRECTIONS) {
    const to = add(from, direction);
    if (isInPalace(to, piece.color)) {
      pushIfLandable(moves, board, piece, from, to);
    }
  }
  return moves;
}

function isClearFileBetween(board: Board, a: Position, b: Position): boolean {
  if (a.x !== b.x) return false;
  const start = Math.min(a.y, b.y) + 1;
  const end = Math.max(a.y, b.y);
  for (let y = start; y < end; y += 1) {
    if (board[y][a.x]) return false;
  }
  return true;
}

function generateGeneralMoves(board: Board, piece: Piece, from: Position): Move[] {
  const moves: Move[] = [];
  for (const direction of ORTHOGONAL_DIRECTIONS) {
    const to = add(from, direction);
    if (isInPalace(to, piece.color)) {
      pushIfLandable(moves, board, piece, from, to);
    }
  }

  // The flying-general capture is legal when the enemy general is the first
  // piece on the same open file. The normal self-check filter still applies.
  const enemyGeneral = findGeneral(board, oppositeColor(piece.color));
  if (enemyGeneral && isClearFileBetween(board, from, enemyGeneral)) {
    moves.push({ from, to: enemyGeneral });
  }
  return moves;
}

function generateSoldierMoves(board: Board, piece: Piece, from: Position): Move[] {
  const moves: Move[] = [];
  const forward = piece.color === "red" ? -1 : 1;
  pushIfLandable(moves, board, piece, from, { x: from.x, y: from.y + forward });

  if (hasCrossedRiver(from, piece.color)) {
    pushIfLandable(moves, board, piece, from, { x: from.x - 1, y: from.y });
    pushIfLandable(moves, board, piece, from, { x: from.x + 1, y: from.y });
  }
  return moves;
}

export function generatePseudoLegalMovesForPiece(
  board: Board,
  from: Position,
): Move[] {
  assertBoardShape(board);
  if (!isInsideBoard(from)) return [];
  const piece = board[from.y][from.x];
  if (!piece) return [];

  switch (piece.type) {
    case "chariot":
      return generateChariotMoves(board, piece, from);
    case "cannon":
      return generateCannonMoves(board, piece, from);
    case "horse":
      return generateHorseMoves(board, piece, from);
    case "elephant":
      return generateElephantMoves(board, piece, from);
    case "advisor":
      return generateAdvisorMoves(board, piece, from);
    case "general":
      return generateGeneralMoves(board, piece, from);
    case "soldier":
      return generateSoldierMoves(board, piece, from);
  }
}

/** Generate movement-rule-valid moves without filtering self-check. */
export function generatePseudoLegalMoves(
  state: Pick<GameState, "board" | "turn">,
  from?: Position,
): Move[] {
  assertBoardShape(state.board);
  if (from) {
    const piece = getPiece(state.board, from);
    return piece?.color === state.turn
      ? generatePseudoLegalMovesForPiece(state.board, from)
      : [];
  }

  const moves: Move[] = [];
  for (let y = 0; y < BOARD_RANKS; y += 1) {
    for (let x = 0; x < BOARD_FILES; x += 1) {
      const piece = state.board[y][x];
      if (piece?.color === state.turn) {
        moves.push(...generatePseudoLegalMovesForPiece(state.board, { x, y }));
      }
    }
  }
  return moves;
}

function moveOnBoardUnchecked(board: Board, move: Move): Board {
  const next = cloneBoard(board);
  next[move.to.y][move.to.x] = next[move.from.y][move.from.x];
  next[move.from.y][move.from.x] = null;
  return next;
}

/**
 * A side is in check when its general is attacked. A missing general is treated
 * as checked, making captured-general positions unambiguously terminal.
 */
export function isInCheck(
  state: Pick<GameState, "board">,
  color: Color,
): boolean {
  assertBoardShape(state.board);
  const general = findGeneral(state.board, color);
  if (!general) return true;

  const attacker = oppositeColor(color);
  for (let y = 0; y < BOARD_RANKS; y += 1) {
    for (let x = 0; x < BOARD_FILES; x += 1) {
      const piece = state.board[y][x];
      if (piece?.color !== attacker) continue;
      const attacks = generatePseudoLegalMovesForPiece(state.board, { x, y });
      if (attacks.some((move) => samePosition(move.to, general))) return true;
    }
  }
  return false;
}

export function isLegalMove(
  state: Pick<GameState, "board" | "turn">,
  move: Move,
): boolean {
  if (!isInsideBoard(move.from) || !isInsideBoard(move.to)) return false;
  const piece = getPiece(state.board, move.from);
  if (!piece || piece.color !== state.turn) return false;
  const isPseudoLegal = generatePseudoLegalMovesForPiece(state.board, move.from).some(
    (candidate) => samePosition(candidate.to, move.to),
  );
  if (!isPseudoLegal) return false;

  const nextBoard = moveOnBoardUnchecked(state.board, move);
  return !isInCheck({ board: nextBoard }, state.turn);
}

/** Generate fully legal moves, including the self-check/facing-generals rule. */
export function generateLegalMoves(
  state: Pick<GameState, "board" | "turn">,
  from?: Position,
): Move[] {
  return generatePseudoLegalMoves(state, from).filter((move) => isLegalMove(state, move));
}

export function getGameStatus(
  state: Pick<GameState, "board" | "turn">,
): GameStatus {
  assertBoardShape(state.board);
  const currentGeneral = findGeneral(state.board, state.turn);
  const otherGeneral = findGeneral(state.board, oppositeColor(state.turn));

  if (!currentGeneral || !otherGeneral) {
    const winner = !currentGeneral
      ? oppositeColor(state.turn)
      : state.turn;
    return {
      phase: "general-captured",
      turn: state.turn,
      inCheck: !currentGeneral,
      winner,
      legalMoveCount: 0,
    };
  }

  const inCheck = isInCheck(state, state.turn);
  const legalMoveCount = generateLegalMoves(state).length;
  if (legalMoveCount === 0) {
    return {
      phase: inCheck ? "checkmate" : "stalemate",
      turn: state.turn,
      inCheck,
      // In Xiangqi, unlike western chess, stalemate is a loss.
      winner: oppositeColor(state.turn),
      legalMoveCount,
    };
  }
  return {
    phase: inCheck ? "check" : "ongoing",
    turn: state.turn,
    inCheck,
    winner: null,
    legalMoveCount,
  };
}

export function applyMove(
  state: GameState,
  move: Move,
  options: ApplyMoveOptions = {},
): GameState {
  const validate = options.validate ?? true;
  if (!isInsideBoard(move.from) || !isInsideBoard(move.to)) {
    throw new Error("Move coordinates are outside the Xiangqi board.");
  }
  const piece = getPiece(state.board, move.from);
  if (!piece) throw new Error("There is no piece on the source square.");
  if (piece.color !== state.turn) throw new Error(`It is ${state.turn}'s turn.`);
  if (validate && !isLegalMove(state, move)) throw new Error("Illegal Xiangqi move.");

  const captured = getPiece(state.board, move.to);
  const nextBoard = moveOnBoardUnchecked(state.board, move);
  let notation: string | undefined;
  if (options.recordNotation ?? true) {
    notation = formatVietnameseMoveCore(state, move);
  }
  return {
    board: nextBoard,
    turn: oppositeColor(state.turn),
    ply: state.ply + 1,
    history: [...state.history, { move, piece, captured, notation }],
  };
}

export function tryApplyMove(
  state: GameState,
  move: Move,
  options?: ApplyMoveOptions,
): GameState | null {
  try {
    return applyMove(state, move, options);
  } catch {
    return null;
  }
}
