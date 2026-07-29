import {
  cloneBoard,
  findGeneral,
  hasCrossedRiver,
  oppositeColor,
} from "./board";
import {
  generateLegalMoves,
  generatePseudoLegalMoves,
  isInCheck,
} from "./engine";
import type { Color, GameState, Move, Piece, PieceType } from "./types";
import { boardKey } from "./board";

/** The campaign levels, from deliberately careless to the browser-safe boss. */
export type AILevel = 1 | 2 | 3 | 4 | 5;

interface EvaluationTuning {
  readonly mobility: number;
  readonly checkPressure: number;
  readonly palaceGuard: number;
  readonly soldierAdvance: number;
  readonly centerControl: number;
}

export interface AIProfile {
  readonly level: AILevel;
  readonly name: string;
  readonly style: string;
  /** Maximum normal-search plies. Captures may be extended by quiescence. */
  readonly maxDepth: number;
  readonly quiescenceDepth: number;
  readonly timeBudgetMs: number;
  readonly nodeBudget: number;
  readonly iterativeDeepening: boolean;
  readonly tuning: EvaluationTuning;
}

export const AI_PROFILES: Readonly<Record<AILevel, AIProfile>> = {
  1: {
    level: 1,
    name: "Trương Phi Đãng Trí",
    style: "Đi ngẫu nhiên và đôi lúc cố tình bỏ qua nước tốt.",
    maxDepth: 0,
    quiescenceDepth: 0,
    timeBudgetMs: 20,
    nodeBudget: 500,
    iterativeDeepening: false,
    tuning: {
      mobility: 0,
      checkPressure: 20,
      palaceGuard: 4,
      soldierAdvance: 4,
      centerControl: 2,
    },
  },
  2: {
    level: 2,
    name: "Quan Vũ Kiêu Hùng",
    style: "Ưu tiên ăn quân và nhìn trước một lớp, nhưng dễ dính bẫy dài.",
    maxDepth: 1,
    quiescenceDepth: 0,
    timeBudgetMs: 60,
    nodeBudget: 2_500,
    iterativeDeepening: false,
    tuning: {
      mobility: 1,
      checkPressure: 35,
      palaceGuard: 7,
      soldierAdvance: 5,
      centerControl: 3,
    },
  },
  3: {
    level: 3,
    name: "Tào Tháo Đa Nghi",
    style: "Alpha-beta ba lớp, coi trọng an toàn Tướng và thế phòng thủ.",
    maxDepth: 3,
    quiescenceDepth: 1,
    timeBudgetMs: 260,
    nodeBudget: 35_000,
    iterativeDeepening: true,
    tuning: {
      mobility: 2,
      checkPressure: 75,
      palaceGuard: 15,
      soldierAdvance: 6,
      centerControl: 4,
    },
  },
  4: {
    level: 4,
    name: "Tư Mã Ý Thâm Trầm",
    style: "Iterative deepening, sắp nước chiến thuật và mở rộng chuỗi ăn quân.",
    maxDepth: 4,
    quiescenceDepth: 3,
    timeBudgetMs: 550,
    nodeBudget: 100_000,
    iterativeDeepening: true,
    tuning: {
      mobility: 3,
      checkPressure: 95,
      palaceGuard: 18,
      soldierAdvance: 7,
      centerControl: 5,
    },
  },
  5: {
    level: 5,
    name: "Gia Cát Lượng Thần Cơ",
    style: "Tìm kiếm sâu dần với cache thế cờ và ngân sách an toàn trình duyệt.",
    maxDepth: 6,
    quiescenceDepth: 4,
    timeBudgetMs: 950,
    nodeBudget: 240_000,
    iterativeDeepening: true,
    tuning: {
      mobility: 4,
      checkPressure: 120,
      palaceGuard: 22,
      soldierAdvance: 8,
      centerControl: 6,
    },
  },
};

export interface AIOptions {
  /** A number or string makes all stochastic choices reproducible. */
  readonly seed?: number | string;
  /** Overrides the profile wall-clock budget. Use Infinity for offline analysis. */
  readonly timeBudgetMs?: number;
  /** Overrides the deterministic node ceiling. */
  readonly nodeBudget?: number;
  /** Caps the requested profile depth; useful on slower devices. */
  readonly maxDepth?: number;
  /** Reuse this table between turns to retain useful principal variations. */
  readonly transpositionTable?: TranspositionTable;
  readonly signal?: AbortSignal;
  /** Injectable monotonic clock for tests and non-browser runtimes. */
  readonly now?: () => number;
}

export interface AIResult {
  readonly move: Move | null;
  /** Score from the player-to-move's point of view at the root. */
  readonly score: number;
  readonly completedDepth: number;
  readonly nodes: number;
  readonly elapsedMs: number;
  readonly timedOut: boolean;
  readonly principalVariation: readonly Move[];
  readonly profile: AIProfile;
}

type TTFlag = "exact" | "lower" | "upper";

interface TTEntry {
  readonly depth: number;
  readonly score: number;
  readonly flag: TTFlag;
  readonly bestMove: Move | null;
}

/** Small bounded cache; callers may retain one instance for an entire match. */
export class TranspositionTable {
  readonly maxEntries: number;
  private readonly entries = new Map<string, TTEntry>();

  constructor(maxEntries = 60_000) {
    this.maxEntries = Math.max(128, Math.floor(maxEntries));
  }

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
  }

  /** @internal Search implementation detail. */
  lookup(key: string): TTEntry | undefined {
    return this.entries.get(key);
  }

  /** @internal Search implementation detail. */
  store(key: string, entry: TTEntry): void {
    const previous = this.entries.get(key);
    if (previous && previous.depth > entry.depth) return;

    if (previous) this.entries.delete(key);
    while (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    this.entries.set(key, entry);
  }
}

const PIECE_VALUES: Readonly<Record<PieceType, number>> = {
  general: 30_000,
  chariot: 900,
  cannon: 450,
  horse: 420,
  elephant: 210,
  advisor: 210,
  soldier: 100,
};

const MATE_SCORE = 1_000_000;
const SEARCH_INFINITY = MATE_SCORE + 100_000;
const STOP_SEARCH = Symbol("stop-xiangqi-search");

interface SearchContext {
  readonly profile: AIProfile;
  readonly deadline: number;
  readonly nodeBudget: number;
  readonly now: () => number;
  readonly signal?: AbortSignal;
  readonly table: TranspositionTable;
  readonly killers: Map<number, readonly [string | null, string | null]>;
  readonly history: Map<string, number>;
  nodes: number;
  timedOut: boolean;
}

interface RootSearchResult {
  readonly move: Move;
  readonly score: number;
}

function resolveLevel(level: AILevel): AIProfile {
  const profile = AI_PROFILES[level];
  if (!profile) throw new RangeError(`Unsupported Xiangqi AI level: ${level}`);
  return profile;
}

function defaultNow(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

function moveKey(move: Move): string {
  return `${move.from.x}${move.from.y}-${move.to.x}${move.to.y}`;
}

function tableKey(state: GameState, level: AILevel): string {
  // Evaluation weights differ by level, so scores from two personalities must
  // never share the same cache slot even when a caller reuses one table.
  return `${level}|${boardKey(state)}`;
}

function scoreToTable(score: number, ply: number): number {
  if (score > MATE_SCORE - 10_000) return score + ply;
  if (score < -MATE_SCORE + 10_000) return score - ply;
  return score;
}

function scoreFromTable(score: number, ply: number): number {
  if (score > MATE_SCORE - 10_000) return score - ply;
  if (score < -MATE_SCORE + 10_000) return score + ply;
  return score;
}

function sameMove(a: Move | null | undefined, b: Move): boolean {
  return Boolean(
    a &&
      a.from.x === b.from.x &&
      a.from.y === b.from.y &&
      a.to.x === b.to.x &&
      a.to.y === b.to.y,
  );
}

function createRng(seed: number | string | undefined): () => number {
  let value: number;
  if (typeof seed === "number" && Number.isFinite(seed)) {
    value = seed >>> 0;
  } else {
    const text = seed === undefined
      ? `${Date.now()}:${Math.random()}`
      : String(seed);
    value = 2_166_136_261;
    for (let index = 0; index < text.length; index += 1) {
      value ^= text.charCodeAt(index);
      value = Math.imul(value, 16_777_619);
    }
  }

  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let mixed = value;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function pieceAt(state: GameState, move: Move): Piece | null {
  return state.board[move.from.y]?.[move.from.x] ?? null;
}

function capturedBy(state: GameState, move: Move): Piece | null {
  return state.board[move.to.y]?.[move.to.x] ?? null;
}

/** Fast immutable child creation for moves already returned by generateLegalMoves. */
function makeSearchState(state: GameState, move: Move): GameState {
  const board = cloneBoard(state.board);
  board[move.to.y][move.to.x] = board[move.from.y][move.from.x];
  board[move.from.y][move.from.x] = null;
  return {
    board,
    turn: oppositeColor(state.turn),
    ply: state.ply + 1,
    // Search variations are not real game history and should not allocate records.
    history: state.history,
  };
}

function orientedAdvance(color: Color, y: number): number {
  return color === "red" ? 9 - y : y;
}

function positionalBonus(
  piece: Piece,
  x: number,
  y: number,
  tuning: EvaluationTuning,
): number {
  const center = 4 - Math.abs(4 - x);
  const advance = orientedAdvance(piece.color, y);

  switch (piece.type) {
    case "soldier":
      return (
        advance * tuning.soldierAdvance +
        center * tuning.centerControl +
        (hasCrossedRiver({ x, y }, piece.color) ? 42 : 0)
      );
    case "horse":
      return center * tuning.centerControl * 2 + Math.min(advance, 5) * 3;
    case "cannon":
      return center * tuning.centerControl + Math.min(advance, 5) * 2;
    case "chariot":
      return center * Math.max(1, tuning.centerControl / 2) + Math.min(advance, 6);
    case "advisor":
    case "elephant":
      return advance <= 3 ? tuning.palaceGuard : 0;
    case "general":
      return x === 4 ? tuning.palaceGuard / 2 : 0;
  }
}

function palaceDefenderScore(state: GameState, color: Color): number {
  const general = findGeneral(state.board, color);
  if (!general) return 0;
  let defenders = 0;
  for (let y = 0; y < state.board.length; y += 1) {
    for (let x = 0; x < state.board[y].length; x += 1) {
      const piece = state.board[y][x];
      if (
        piece?.color === color &&
        (piece.type === "advisor" || piece.type === "elephant") &&
        Math.abs(x - general.x) + Math.abs(y - general.y) <= 4
      ) {
        defenders += 1;
      }
    }
  }
  return defenders;
}

/**
 * Static material/position evaluation. Positive means `perspective` is better.
 * It is exported so analysis panels and tests can explain an AI decision.
 */
export function evaluatePosition(
  state: GameState,
  perspective: Color = state.turn,
  level: AILevel = 3,
): number {
  const tuning = resolveLevel(level).tuning;
  let redScore = 0;
  let blackScore = 0;

  for (let y = 0; y < state.board.length; y += 1) {
    for (let x = 0; x < state.board[y].length; x += 1) {
      const piece = state.board[y][x];
      if (!piece) continue;
      const value = PIECE_VALUES[piece.type] + positionalBonus(piece, x, y, tuning);
      if (piece.color === "red") redScore += value;
      else blackScore += value;
    }
  }

  if (!findGeneral(state.board, "red")) redScore -= MATE_SCORE;
  if (!findGeneral(state.board, "black")) blackScore -= MATE_SCORE;

  redScore += palaceDefenderScore(state, "red") * tuning.palaceGuard;
  blackScore += palaceDefenderScore(state, "black") * tuning.palaceGuard;

  if (tuning.mobility > 0) {
    const redMobility = generatePseudoLegalMoves({ board: state.board, turn: "red" }).length;
    const blackMobility = generatePseudoLegalMoves({ board: state.board, turn: "black" }).length;
    redScore += redMobility * tuning.mobility;
    blackScore += blackMobility * tuning.mobility;
  }

  // In a legal search state only the side to move can be in check, so one call
  // is enough and avoids doubling the most expensive part of leaf evaluation.
  if (isInCheck(state, state.turn)) {
    if (state.turn === "red") redScore -= tuning.checkPressure;
    else blackScore -= tuning.checkPressure;
  }

  const score = redScore - blackScore;
  return perspective === "red" ? score : -score;
}

function checkBudget(context: SearchContext): void {
  context.nodes += 1;
  if (
    context.signal?.aborted ||
    context.nodes > context.nodeBudget ||
    context.now() >= context.deadline
  ) {
    context.timedOut = true;
    throw STOP_SEARCH;
  }
}

function moveOrderingScore(
  state: GameState,
  move: Move,
  ttMove: Move | null | undefined,
  ply: number,
  context: SearchContext,
): number {
  if (sameMove(ttMove, move)) return 2_000_000;

  const attacker = pieceAt(state, move);
  const victim = capturedBy(state, move);
  let score = 0;
  if (victim) {
    score += 1_000_000 + PIECE_VALUES[victim.type] * 16;
    if (attacker) score -= PIECE_VALUES[attacker.type];
  } else {
    const key = moveKey(move);
    const killers = context.killers.get(ply);
    if (killers?.[0] === key) score += 800_000;
    else if (killers?.[1] === key) score += 700_000;
    score += context.history.get(`${state.turn}:${key}`) ?? 0;
  }

  // Deterministic positional tiebreaks improve reproducibility and cache reuse.
  score += 4 - Math.abs(4 - move.to.x);
  return score;
}

function orderMoves(
  state: GameState,
  moves: readonly Move[],
  ttMove: Move | null | undefined,
  ply: number,
  context: SearchContext,
): Move[] {
  return moves
    .map((move) => ({
      move,
      score: moveOrderingScore(state, move, ttMove, ply, context),
      key: moveKey(move),
    }))
    .sort((a, b) => b.score - a.score || a.key.localeCompare(b.key))
    .map(({ move }) => move);
}

function rememberCutoff(
  state: GameState,
  move: Move,
  depth: number,
  ply: number,
  context: SearchContext,
): void {
  if (capturedBy(state, move)) return;
  const key = moveKey(move);
  const previous = context.killers.get(ply) ?? [null, null];
  if (previous[0] !== key) context.killers.set(ply, [key, previous[0]]);
  const historyKey = `${state.turn}:${key}`;
  context.history.set(historyKey, (context.history.get(historyKey) ?? 0) + depth * depth);
}

function terminalScore(state: GameState, legalMoveCount: number, ply: number): number | null {
  if (!findGeneral(state.board, state.turn)) return -MATE_SCORE + ply;
  if (!findGeneral(state.board, oppositeColor(state.turn))) return MATE_SCORE - ply;
  // Stalemate is a loss in Xiangqi, just like checkmate.
  if (legalMoveCount === 0) return -MATE_SCORE + ply;
  return null;
}

function quiescence(
  state: GameState,
  legalMoves: readonly Move[],
  alphaInput: number,
  beta: number,
  remainingDepth: number,
  ply: number,
  context: SearchContext,
): number {
  let alpha = alphaInput;
  const inCheck = isInCheck(state, state.turn);
  const standPat = evaluatePosition(state, state.turn, context.profile.level);

  if (!inCheck) {
    if (standPat >= beta) return standPat;
    if (standPat > alpha) alpha = standPat;
  }
  if (remainingDepth <= 0) return inCheck ? standPat : alpha;

  const tacticalMoves = inCheck
    ? legalMoves
    : legalMoves.filter((move) => capturedBy(state, move) !== null);
  if (tacticalMoves.length === 0) return inCheck ? standPat : alpha;

  const ordered = orderMoves(state, tacticalMoves, null, ply, context);
  for (const move of ordered) {
    const child = makeSearchState(state, move);
    checkBudget(context);
    const childMoves = generateLegalMoves(child);
    const terminal = terminalScore(child, childMoves.length, ply + 1);
    const score = terminal === null
      ? -quiescence(
          child,
          childMoves,
          -beta,
          -alpha,
          remainingDepth - 1,
          ply + 1,
          context,
        )
      : -terminal;
    if (score >= beta) return score;
    if (score > alpha) alpha = score;
  }
  return alpha;
}

function negamax(
  state: GameState,
  depth: number,
  alphaInput: number,
  betaInput: number,
  ply: number,
  context: SearchContext,
): number {
  checkBudget(context);
  const key = tableKey(state, context.profile.level);
  const cached = context.table.lookup(key);
  let alpha = alphaInput;
  let beta = betaInput;

  if (cached && cached.depth >= depth) {
    const cachedScore = scoreFromTable(cached.score, ply);
    if (cached.flag === "exact") return cachedScore;
    if (cached.flag === "lower") alpha = Math.max(alpha, cachedScore);
    else beta = Math.min(beta, cachedScore);
    if (alpha >= beta) return cachedScore;
  }

  const legalMoves = generateLegalMoves(state);
  const terminal = terminalScore(state, legalMoves.length, ply);
  if (terminal !== null) return terminal;
  if (depth <= 0) {
    return quiescence(
      state,
      legalMoves,
      alpha,
      beta,
      context.profile.quiescenceDepth,
      ply,
      context,
    );
  }

  const originalAlpha = alpha;
  const ordered = orderMoves(state, legalMoves, cached?.bestMove, ply, context);
  let bestScore = -SEARCH_INFINITY;
  let bestMove: Move | null = null;

  for (const move of ordered) {
    const child = makeSearchState(state, move);
    const score = -negamax(child, depth - 1, -beta, -alpha, ply + 1, context);
    if (score > bestScore) {
      bestScore = score;
      bestMove = move;
    }
    if (score > alpha) alpha = score;
    if (alpha >= beta) {
      rememberCutoff(state, move, depth, ply, context);
      break;
    }
  }

  const flag: TTFlag = bestScore <= originalAlpha
    ? "upper"
    : bestScore >= betaInput
      ? "lower"
      : "exact";
  context.table.store(key, {
    depth,
    score: scoreToTable(bestScore, ply),
    flag,
    bestMove,
  });
  return bestScore;
}

function searchRoot(
  state: GameState,
  legalMoves: readonly Move[],
  depth: number,
  context: SearchContext,
): RootSearchResult {
  const rootKey = tableKey(state, context.profile.level);
  const cached = context.table.lookup(rootKey);
  const ordered = orderMoves(state, legalMoves, cached?.bestMove, 0, context);
  let alpha = -SEARCH_INFINITY;
  const beta = SEARCH_INFINITY;
  let bestMove = ordered[0];
  let bestScore = -SEARCH_INFINITY;

  for (const move of ordered) {
    checkBudget(context);
    const child = makeSearchState(state, move);
    const score = -negamax(child, depth - 1, -beta, -alpha, 1, context);
    if (score > bestScore) {
      bestScore = score;
      bestMove = move;
    }
    if (score > alpha) alpha = score;
  }

  context.table.store(rootKey, {
    depth,
    score: bestScore,
    flag: "exact",
    bestMove,
  });
  return { move: bestMove, score: bestScore };
}

function immediateMoveScores(
  state: GameState,
  moves: readonly Move[],
  level: AILevel,
): Array<{ move: Move; score: number }> {
  return moves
    .map((move) => {
      const child = makeSearchState(state, move);
      const captured = capturedBy(state, move);
      const terminal = !findGeneral(child.board, child.turn);
      const captureBias = captured ? PIECE_VALUES[captured.type] / 12 : 0;
      return {
        move,
        score: terminal
          ? MATE_SCORE
          : evaluatePosition(child, state.turn, level) + captureBias,
      };
    })
    .sort((a, b) => b.score - a.score || moveKey(a.move).localeCompare(moveKey(b.move)));
}

function chooseEasyMove(
  state: GameState,
  moves: readonly Move[],
  level: 1 | 2,
  rng: () => number,
): RootSearchResult {
  const scored = immediateMoveScores(state, moves, level);
  if (level === 1) {
    // Most turns are fully random; sometimes select from the weaker half to
    // produce the intentional "Đãng Trí" blunder personality.
    const pool = rng() < 0.72
      ? scored
      : scored.slice(Math.floor(scored.length / 2));
    const picked = pool[Math.min(pool.length - 1, Math.floor(rng() * pool.length))];
    return picked;
  }

  // Quan Vũ normally takes the best immediate gain, with a small seeded chance
  // to pick another top candidate. It does not calculate a long trap sequence.
  const top = scored.slice(0, Math.min(3, scored.length));
  const index = rng() < 0.78 ? 0 : Math.floor(rng() * top.length);
  return top[index];
}

function extractPrincipalVariation(
  root: GameState,
  firstMove: Move | null,
  depth: number,
  table: TranspositionTable,
  level: AILevel,
): Move[] {
  if (!firstMove) return [];
  const variation: Move[] = [];
  const visited = new Set<string>();
  let state = root;
  let move: Move | null = firstMove;

  for (let ply = 0; ply < depth && move; ply += 1) {
    const key = boardKey(state);
    if (visited.has(key)) break;
    visited.add(key);
    const legal = generateLegalMoves(state);
    const actual = legal.find((candidate) => sameMove(move, candidate));
    if (!actual) break;
    variation.push(actual);
    state = makeSearchState(state, actual);
    move = table.lookup(tableKey(state, level))?.bestMove ?? null;
  }
  return variation;
}

/**
 * Select a legal move without mutating `state`.
 *
 * Levels 3-5 stop on either the wall-clock or node budget and always return the
 * best move from the last fully completed iteration. Consequently level 5 can
 * reach six plies in quiet/sparse positions, but deliberately makes no fixed
 * 7-10-ply promise on a busy browser board.
 */
export function chooseAIMove(
  state: GameState,
  level: AILevel,
  options: AIOptions = {},
): AIResult {
  const profile = resolveLevel(level);
  const now = options.now ?? defaultNow;
  const startedAt = now();
  const legalMoves = generateLegalMoves(state);
  if (legalMoves.length === 0) {
    return {
      move: null,
      score: -MATE_SCORE,
      completedDepth: 0,
      nodes: 0,
      elapsedMs: Math.max(0, now() - startedAt),
      timedOut: false,
      principalVariation: [],
      profile,
    };
  }

  const rng = createRng(options.seed);
  if (level <= 2) {
    const easyLevel = level as 1 | 2;
    const choice = chooseEasyMove(state, legalMoves, easyLevel, rng);
    return {
      move: choice.move,
      score: choice.score,
      completedDepth: level === 1 ? 0 : 1,
      nodes: legalMoves.length,
      elapsedMs: Math.max(0, now() - startedAt),
      timedOut: false,
      principalVariation: [choice.move],
      profile,
    };
  }

  const requestedBudget = options.timeBudgetMs ?? profile.timeBudgetMs;
  const timeBudget = Number.isFinite(requestedBudget)
    ? Math.max(0, requestedBudget)
    : Number.POSITIVE_INFINITY;
  const requestedNodes = options.nodeBudget ?? profile.nodeBudget;
  const nodeBudget = Number.isFinite(requestedNodes)
    ? Math.max(1, Math.floor(requestedNodes))
    : Number.POSITIVE_INFINITY;
  const maxDepth = Math.max(
    1,
    Math.min(profile.maxDepth, Math.floor(options.maxDepth ?? profile.maxDepth)),
  );
  const table = options.transpositionTable ?? new TranspositionTable();
  const context: SearchContext = {
    profile,
    deadline: startedAt + timeBudget,
    nodeBudget,
    now,
    signal: options.signal,
    table,
    killers: new Map(),
    history: new Map(),
    nodes: 0,
    timedOut: false,
  };

  // A deterministic legal fallback is available even if the first iteration
  // cannot finish within a very small caller-supplied budget.
  const fallback = orderMoves(state, legalMoves, null, 0, context)[0];
  let bestMove = fallback;
  let bestScore = evaluatePosition(makeSearchState(state, fallback), state.turn, level);
  let completedDepth = 0;
  const firstDepth = profile.iterativeDeepening ? 1 : maxDepth;

  for (let depth = firstDepth; depth <= maxDepth; depth += 1) {
    try {
      const result = searchRoot(state, legalMoves, depth, context);
      bestMove = result.move;
      bestScore = result.score;
      completedDepth = depth;
      if (Math.abs(bestScore) >= MATE_SCORE - 100) break;
    } catch (error) {
      if (error !== STOP_SEARCH) throw error;
      break;
    }
    if (!profile.iterativeDeepening) break;
  }

  return {
    move: bestMove,
    score: bestScore,
    completedDepth,
    nodes: context.nodes,
    elapsedMs: Math.max(0, now() - startedAt),
    timedOut: context.timedOut,
    principalVariation: extractPrincipalVariation(
      state,
      bestMove,
      Math.max(1, completedDepth),
      table,
      level,
    ),
    profile,
  };
}

/** Convenience API for callers that only need the selected legal move. */
export function findBestMove(
  state: GameState,
  level: AILevel,
  options?: AIOptions,
): Move | null {
  return chooseAIMove(state, level, options).move;
}
