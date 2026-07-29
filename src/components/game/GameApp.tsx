"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  createRoomInvite,
  isSupabaseRoomConfigured,
  useRoom,
} from "@/hooks/useRoom";
import {
  AI_PROFILES,
  applyMove,
  chooseAIMove,
  createInitialState,
  generateLegalMoves,
  getGameStatus,
  type AILevel,
  type AIResult,
  type GameState,
  type Move,
  type PieceType,
  type Position,
} from "@/lib/xiangqi";
import {
  pickVietnameseVoice,
  playCaptureSound,
  playCheckSound,
  playMoveSound,
  playVictorySound,
} from "@/lib/game-audio";
import { getAICaptureTaunt, type AICaptureTaunt } from "@/lib/ai-taunts";
import {
  DEFAULT_PROGRESS,
  loadProgress,
  mergeProgress,
  recordVictory,
  syncCampaignProgress,
  type CampaignProgress,
} from "@/lib/progression";
import {
  parsePlayerName,
  parseRoomChatText,
  PLAYER_NAME_MAX_LENGTH,
  ROOM_CHAT_MAX_LENGTH,
} from "@/lib/rooms/protocol";
import type { RoomPlayers } from "@/lib/rooms/types";
import { describeLegalMoveHint, XiangqiBoard } from "./XiangqiBoard";

type GameMode = "campaign" | "room";
type SideTab = "moves" | "chat";

interface GameAppProps {
  readonly mode: GameMode;
  readonly roomId?: string;
}

interface ChatMessage {
  readonly id: string;
  readonly author: "you" | "opponent" | "system";
  readonly text: string;
}

interface AITauntBubble extends AICaptureTaunt {
  readonly id: string;
}

type NameDialogIntent = "create" | "join";

const DEFAULT_ROOM_PLAYERS: RoomPlayers = {
  red: "Chủ phòng",
  black: null,
};

function roomNameStorageKey(roomId: string): string {
  return `ky-vuong-room-name:${roomId}`;
}

function readStoredRoomName(roomId: string | undefined): string {
  if (!roomId || typeof window === "undefined") return "";
  try {
    return window.sessionStorage.getItem(roomNameStorageKey(roomId)) ?? "";
  } catch {
    return "";
  }
}

function storeRoomName(roomId: string | undefined, name: string): void {
  if (!roomId || typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(roomNameStorageKey(roomId), name);
  } catch {
    // Private browsing can disable storage. The in-memory state still lets
    // the current tab join the room.
  }
}

const LEVEL_COPY: ReadonlyArray<{
  level: AILevel;
  shortName: string;
  epithet: string;
  behavior: string;
}> = [
  {
    level: 1,
    shortName: "Trương Phi",
    epithet: "Đãng Trí",
    behavior: "Đi ngẫu nhiên, đôi lúc tự dâng quân.",
  },
  {
    level: 2,
    shortName: "Quan Vũ",
    epithet: "Kiêu Hùng",
    behavior: "Ham ăn quân, chưa nhìn ra bẫy dài.",
  },
  {
    level: 3,
    shortName: "Tào Tháo",
    epithet: "Đa Nghi",
    behavior: "Giữ cung chặt, ép quân có tính toán.",
  },
  {
    level: 4,
    shortName: "Tư Mã Ý",
    epithet: "Thâm Trầm",
    behavior: "Đọc nước chiến thuật và phản công nhanh.",
  },
  {
    level: 5,
    shortName: "Gia Cát Lượng",
    epithet: "Thần Cơ",
    behavior: "Tìm sâu dần trong ngân sách an toàn trình duyệt.",
  },
];

const STICKERS = ["😂", "🍜", "❤️", "😱"] as const;
const AI_REPLIES = [
  "Cười sớm thế? Coi chừng mất Xe!",
  "Quân sư đang bấm độn, chờ chút nhé.",
  "Nước này trông quen lắm, hình như sắp có người khóc.",
  "Đánh tiếp đi, cơm còn nóng!",
] as const;

function makeId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function samePosition(a: Position, b: Position): boolean {
  return a.x === b.x && a.y === b.y;
}

function runAIInWorker(state: GameState, level: AILevel): Promise<AIResult> {
  if (typeof Worker === "undefined") return Promise.resolve(chooseAIMove(state, level));
  return new Promise((resolve) => {
    const id = Date.now();
    let settled = false;
    let worker: Worker;
    try {
      worker = new Worker(new URL("../../workers/xiangqi-ai.worker.ts", import.meta.url), {
        type: "module",
      });
    } catch {
      resolve(chooseAIMove(state, level));
      return;
    }
    const fallbackTimer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      worker.terminate();
      resolve(chooseAIMove(state, level, { timeBudgetMs: 280, maxDepth: 3 }));
    }, 2_500);
    worker.onmessage = (event: MessageEvent<{ id: number; result: AIResult }>) => {
      if (settled || event.data.id !== id) return;
      settled = true;
      window.clearTimeout(fallbackTimer);
      worker.terminate();
      resolve(event.data.result);
    };
    worker.onerror = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(fallbackTimer);
      worker.terminate();
      resolve(chooseAIMove(state, level, { timeBudgetMs: 280, maxDepth: 3 }));
    };
    worker.postMessage({ id, state, level });
  });
}

function resultTitle(state: GameState): string {
  const status = getGameStatus(state);
  if (!status.winner) return "Ván cờ kết thúc";
  return status.winner === "red" ? "Đại thắng qua ải!" : "Bị máy hành rồi!";
}

export function GameApp({ mode, roomId }: GameAppProps) {
  const router = useRouter();
  const [roomName, setRoomName] = useState("");
  const [roomNameReady, setRoomNameReady] = useState(mode !== "room");
  const [nameDialog, setNameDialog] = useState<NameDialogIntent | null>(null);
  const [nameDraft, setNameDraft] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [savingName, setSavingName] = useState(false);
  const {
    seat: roomSeat,
    status: roomStatus,
    lastMessage: roomMessage,
    send: sendRoom,
    error: roomError,
    players: roomPlayers = DEFAULT_ROOM_PLAYERS,
  } = useRoom(mode === "room" ? roomId : undefined, mode === "room" ? roomName : undefined);
  const [game, setGame] = useState<GameState>(() => createInitialState());
  const gameRef = useRef(game);
  const [level, setLevel] = useState<AILevel>(1);
  const [progress, setProgress] = useState<CampaignProgress>(DEFAULT_PROGRESS);
  const [selected, setSelected] = useState<Position | null>(null);
  const [lastMove, setLastMove] = useState<Move | null>(null);
  const [captureAt, setCaptureAt] = useState<Position | null>(null);
  const [aiTaunt, setAiTaunt] = useState<AITauntBubble | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [aiDetails, setAiDetails] = useState("Chờ khai cuộc");
  const [sideTab, setSideTab] = useState<SideTab>("moves");
  const [chatDraft, setChatDraft] = useState("");
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [vietnameseVoiceAvailable, setVietnameseVoiceAvailable] = useState<boolean | null>(null);
  const [copied, setCopied] = useState(false);
  const [roomUrl, setRoomUrl] = useState("");
  const [creatingRoom, setCreatingRoom] = useState(false);
  const [roomActionError, setRoomActionError] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      author: "system",
      text: "Chạm một quân Đỏ để bắt đầu. Quân sư sẽ chỉ các ô hợp lệ.",
    },
  ]);
  const processedRoomMessage = useRef("");
  const awardedPly = useRef<number | null>(null);
  const captureTimer = useRef<number | null>(null);
  const tauntTimer = useRef<number | null>(null);

  const status = useMemo(() => getGameStatus(game), [game]);
  const activeColor = mode === "room" ? roomSeat : "red";
  const canMove =
    !thinking &&
    status.winner === null &&
    (mode !== "room" || (roomNameReady && roomStatus === "connected")) &&
    activeColor !== "spectator" &&
    game.turn === activeColor;
  const legalMoves = useMemo(
    () => (selected && canMove ? generateLegalMoves(game, selected) : []),
    [canMove, game, selected],
  );
  const legalMoveHint = useMemo(
    () => describeLegalMoveHint(game, selected, legalMoves),
    [game, legalMoves, selected],
  );
  const flipped = mode === "room" && roomSeat === "black";
  const playerHasTurn =
    mode === "campaign"
      ? game.turn === "red"
      : roomSeat !== "spectator" && game.turn === roomSeat;
  const opponentHasTurn =
    mode === "campaign"
      ? game.turn === "black"
      : roomSeat !== "spectator" && game.turn !== roomSeat;
  const playerRole =
    mode === "campaign"
      ? "Bạn · phe Đỏ"
      : roomSeat === "spectator"
        ? "Bạn · khán giả"
        : `${roomName || "Bạn"} · phe ${roomSeat === "red" ? "Đỏ" : "Đen"}`;
  const playerDisplayName =
    mode === "campaign"
      ? "Bạn"
      : roomSeat === "red"
        ? roomPlayers.red
        : roomSeat === "black"
          ? (roomPlayers.black ?? roomName) || "Bạn"
          : roomName || "Khán giả";
  const opponentDisplayName =
    mode === "campaign"
      ? `Máy · ${level}`
      : roomSeat === "red"
        ? roomPlayers.black ?? "Đối thủ"
        : roomSeat === "black"
          ? roomPlayers.red
          : roomPlayers.black ?? roomPlayers.red ?? "Đối thủ";

  useEffect(() => {
    gameRef.current = game;
  }, [game]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!("speechSynthesis" in window)) {
      const timer = globalThis.setTimeout(() => setVietnameseVoiceAvailable(false), 0);
      return () => globalThis.clearTimeout(timer);
    }

    const synthesis = window.speechSynthesis;
    const inspectVoices = () => {
      const voices = synthesis.getVoices();
      if (voices.length > 0) setVietnameseVoiceAvailable(Boolean(pickVietnameseVoice(voices)));
    };
    const initialTimer = window.setTimeout(inspectVoices, 0);
    const fallbackTimer = window.setTimeout(() => {
      setVietnameseVoiceAvailable(Boolean(pickVietnameseVoice(synthesis.getVoices())));
    }, 1_400);
    synthesis.addEventListener("voiceschanged", inspectVoices);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearTimeout(fallbackTimer);
      synthesis.removeEventListener("voiceschanged", inspectVoices);
    };
  }, []);

  useEffect(() => {
    if (mode !== "room") {
      return;
    }
    const hydrationTimer = window.setTimeout(() => {
      const storedName = parsePlayerName(readStoredRoomName(roomId)) ?? "";
      setRoomName(storedName);
      setNameDraft(storedName);
      setRoomNameReady(true);
      if (!storedName) setNameDialog("join");
    }, 0);
    return () => window.clearTimeout(hydrationTimer);
  }, [mode, roomId]);

  useEffect(() => {
    let cancelled = false;
    const hydrationTimer = window.setTimeout(() => {
      setHydrated(true);
      const savedProgress = loadProgress();
      setProgress(savedProgress);
      if (isSupabaseRoomConfigured()) {
        void syncCampaignProgress(savedProgress).then((syncedProgress) => {
          if (!cancelled) {
            setProgress((current) => mergeProgress(current, syncedProgress));
          }
        });
      }
      if (roomId) setRoomUrl(`${window.location.origin}/room/${roomId}`);
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(hydrationTimer);
      if (captureTimer.current) window.clearTimeout(captureTimer.current);
      if (tauntTimer.current) window.clearTimeout(tauntTimer.current);
    };
  }, [roomId]);

  const flashCapture = useCallback((position: Position) => {
    setCaptureAt(position);
    if (captureTimer.current) window.clearTimeout(captureTimer.current);
    captureTimer.current = window.setTimeout(() => setCaptureAt(null), 520);
  }, []);

  const showAITaunt = useCallback((capturedType: PieceType, ply: number) => {
    const taunt = getAICaptureTaunt(capturedType, ply);
    const bubble = { ...taunt, id: makeId() } satisfies AITauntBubble;
    setAiTaunt(bubble);
    setMessages((items) => [
      ...items,
      { id: bubble.id, author: "opponent", text: `${taunt.icon} ${taunt.text}` },
    ]);
    if (tauntTimer.current) window.clearTimeout(tauntTimer.current);
    tauntTimer.current = window.setTimeout(() => {
      setAiTaunt((current) => (current?.id === bubble.id ? null : current));
      tauntTimer.current = null;
    }, 2_400);
  }, []);

  const commitMove = useCallback(
    (base: GameState, move: Move, broadcast: boolean) => {
      const captured = base.board[move.to.y][move.to.x];
      const next = applyMove(base, move);
      const nextStatus = getGameStatus(next);
      setGame(next);
      gameRef.current = next;
      setSelected(null);
      setLastMove(move);
      if (captured) {
        flashCapture(move.to);
        playCaptureSound(captured.type, soundEnabled, voiceEnabled);
        if (mode === "campaign" && base.turn === "black" && captured.color === "red") {
          showAITaunt(captured.type, next.ply);
        }
      } else {
        playMoveSound(soundEnabled);
      }
      if (nextStatus.phase === "check") {
        playCheckSound(soundEnabled, voiceEnabled);
      }
      if (nextStatus.winner === "red" && mode === "campaign") {
        playVictorySound(soundEnabled, voiceEnabled);
      }
      if (broadcast && mode === "room") {
        sendRoom({ type: "move", move, expectedPly: base.ply });
      }
      return next;
    },
    [flashCapture, mode, sendRoom, showAITaunt, soundEnabled, voiceEnabled],
  );

  useEffect(() => {
    if (
      mode !== "campaign" ||
      game.turn !== "black" ||
      status.winner
    ) {
      return;
    }
    let cancelled = false;
    const delay = window.setTimeout(() => {
      setThinking(true);
      setAiDetails(`${AI_PROFILES[level].name} đang bấm độn...`);
      void runAIInWorker(game, level).then((result) => {
        if (cancelled) return;
        if (result.move) commitMove(game, result.move, false);
        setAiDetails(
          `Sâu ${result.completedDepth} lớp / ${result.nodes.toLocaleString("vi-VN")} thế / ${Math.round(result.elapsedMs)} ms`,
        );
        setThinking(false);
      });
    }, 360);
    return () => {
      cancelled = true;
      window.clearTimeout(delay);
    };
  }, [commitMove, game, level, mode, status.winner]);

  useEffect(() => {
    if (
      mode !== "campaign" ||
      status.winner !== "red" ||
      awardedPly.current === game.ply
    ) {
      return;
    }
    awardedPly.current = game.ply;
    const next = recordVictory(progress, level);
    setProgress(next);
    if (next !== progress && isSupabaseRoomConfigured()) {
      void syncCampaignProgress(next).then((syncedProgress) => {
        setProgress((current) => mergeProgress(current, syncedProgress));
      });
    }
  }, [game.ply, level, mode, progress, status.winner]);

  useEffect(() => {
    if (mode !== "room" || !roomMessage) return;
    const messageKey = roomMessage.id;
    if (processedRoomMessage.current === messageKey) return;
    processedRoomMessage.current = messageKey;
    const payload = roomMessage.payload;
    const current = gameRef.current;

    if (payload.type === "hello") {
      // Every peer answers with its snapshot. A reloaded tab can then recover
      // from whichever remaining tab has the highest ply, including Black.
      sendRoom({ type: "sync", state: current });
      return;
    }
    if (payload.type === "sync-request") {
      sendRoom({ type: "sync", state: current });
      return;
    }
    if (payload.type === "sync") {
      if (payload.state.ply >= current.ply) {
        setGame(payload.state);
        gameRef.current = payload.state;
        setSelected(null);
        setLastMove(payload.state.history.at(-1)?.move ?? null);
      }
      return;
    }
    if (payload.type === "reset") {
      window.queueMicrotask(() => {
        setGame(payload.state);
        gameRef.current = payload.state;
        setSelected(null);
        setLastMove(null);
      });
      return;
    }
    if (payload.type === "move") {
      if (payload.expectedPly !== current.ply) {
        sendRoom({ type: "sync-request" });
        return;
      }
      try {
        commitMove(current, payload.move, false);
      } catch {
        sendRoom({ type: "sync-request" });
      }
      return;
    }
    if (payload.type === "chat") {
      setMessages((items) => [
        ...items,
        { id: makeId(), author: "opponent", text: payload.text },
      ]);
    }
  }, [commitMove, mode, roomMessage, roomSeat, sendRoom]);

  const resetGame = useCallback(() => {
    if (mode === "room" && roomSeat !== "red") {
      sendRoom({ type: "sync-request" });
      return;
    }
    const next = createInitialState();
    setGame(next);
    gameRef.current = next;
    setSelected(null);
    setLastMove(null);
    setCaptureAt(null);
    setAiTaunt(null);
    if (tauntTimer.current) {
      window.clearTimeout(tauntTimer.current);
      tauntTimer.current = null;
    }
    setThinking(false);
    setAiDetails("Chờ khai cuộc");
    awardedPly.current = null;
    if (mode === "room" && roomSeat === "red") sendRoom({ type: "reset", state: next });
  }, [mode, roomSeat, sendRoom]);

  function handleSquareClick(position: Position): void {
    if (!canMove) return;
    const piece = game.board[position.y][position.x];
    if (selected) {
      const move = legalMoves.find((candidate) => samePosition(candidate.to, position));
      if (move) {
        commitMove(game, move, true);
        return;
      }
    }
    if (piece?.color === activeColor) setSelected(position);
    else setSelected(null);
  }

  function selectLevel(nextLevel: AILevel): void {
    if (nextLevel > progress.unlockedLevel) return;
    setLevel(nextLevel);
    resetGame();
  }

  function openCreateRoomDialog(): void {
    setNameError(null);
    setNameDraft(roomName || "");
    setNameDialog("create");
  }

  async function submitName(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const normalizedName = parsePlayerName(nameDraft);
    if (!normalizedName) {
      setNameError(`Tên phải có 1–${PLAYER_NAME_MAX_LENGTH} ký tự, không chứa ký tự xuống dòng.`);
      return;
    }

    setNameError(null);
    setSavingName(true);
    setRoomActionError(null);
    if (nameDialog === "create") setCreatingRoom(true);
    try {
      if (nameDialog === "create") {
        const token = await createRoomInvite(normalizedName);
        storeRoomName(token, normalizedName);
        router.push(`/room/${encodeURIComponent(token)}`);
      } else {
        storeRoomName(roomId, normalizedName);
        setRoomName(normalizedName);
        setNameDialog(null);
      }
    } catch (reason) {
      setNameError(reason instanceof Error ? reason.message : "Không thể vào phòng.");
    } finally {
      setCreatingRoom(false);
      setSavingName(false);
    }
  }

  async function copyRoomLink(): Promise<void> {
    if (!roomUrl) return;
    let copiedSuccessfully = false;
    try {
      await navigator.clipboard.writeText(roomUrl);
      copiedSuccessfully = true;
    } catch {
      const input = document.querySelector<HTMLInputElement>("#room-link");
      if (input) {
        input.focus();
        input.select();
        copiedSuccessfully =
          typeof document.execCommand === "function" && document.execCommand("copy");
      }
    }
    if (!copiedSuccessfully) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1_500);
  }

  function sendChatContent(text: string): void {
    setMessages((items) => [...items, { id: makeId(), author: "you", text }]);
    if (mode === "room") {
      sendRoom({ type: "chat", text });
      return;
    }
    window.setTimeout(() => {
      setMessages((items) => [
        ...items,
        {
          id: makeId(),
          author: "opponent",
          text: AI_REPLIES[Math.floor(Math.random() * AI_REPLIES.length)],
        },
      ]);
    }, 520);
  }

  function sendSticker(sticker: (typeof STICKERS)[number]): void {
    sendChatContent(sticker);
  }

  function submitChat(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const text = parseRoomChatText(chatDraft);
    if (!text) return;
    setChatDraft("");
    sendChatContent(text);
  }

  const turnLabel = status.winner
    ? resultTitle(game)
    : thinking
      ? "Đối thủ đang tính nước"
      : mode === "room" && !roomNameReady
        ? "Nhập tên để vào phòng"
        : mode === "room" && roomStatus === "waiting"
          ? "Chờ đối thủ vào phòng"
      : game.turn === activeColor
        ? mode === "room" ? `Đến lượt ${playerDisplayName}` : "Đến lượt bạn"
        : `Lượt quân ${game.turn === "red" ? "Đỏ" : "Đen"}`;

  return (
    <main className={`game-page${captureAt ? " is-shaking" : ""}`}>
      <header className="game-header">
        <Link href="/" className="brand-lockup" aria-label="Về màn hình vượt ải">
          <span className="brand-seal" aria-hidden="true">帥</span>
          <span>
            <strong>Kỳ Vương Tam Quốc</strong>
            <small>Bị máy hành</small>
          </span>
        </Link>

        <nav className="mode-nav" aria-label="Chế độ chơi">
          <Link className={mode === "campaign" ? "is-active" : ""} href="/">
            Vượt ải
          </Link>
          <button
            className={mode === "room" ? "is-active" : ""}
            type="button"
            onClick={openCreateRoomDialog}
            disabled={savingName || creatingRoom}
          >
            {creatingRoom ? "Đang tạo…" : "Đấu bạn"}
          </button>
        </nav>

        <div className="header-actions">
          <span className="rank-score" title="Điểm vượt ải">
            <b>{progress.score}</b> điểm
          </span>
          <button
            className={`utility-button${soundEnabled ? " is-on" : ""}`}
            type="button"
            onClick={() => setSoundEnabled((value) => !value)}
            aria-pressed={soundEnabled}
          >
            {soundEnabled ? "Âm thanh: Bật" : "Âm thanh: Tắt"}
          </button>
          <button
            className={`utility-button${voiceEnabled ? " is-on" : ""}${vietnameseVoiceAvailable === false ? " is-missing" : ""}`}
            type="button"
            onClick={() => setVoiceEnabled((value) => !value)}
            aria-pressed={voiceEnabled}
            title="Cà khịa chỉ đọc khi trình duyệt có voice tiếng Việt (vi-VN)"
          >
            {voiceEnabled
              ? vietnameseVoiceAvailable === false ? "Cà khịa: Thiếu voice Việt" : "Cà khịa: Bật"
              : "Cà khịa: Tắt"}
          </button>
        </div>
      </header>

      <div className="game-layout">
        <aside className="campaign-rail" aria-label={mode === "campaign" ? "Các ải" : "Thông tin phòng"}>
          {mode === "campaign" ? (
            <>
              <div className="rail-heading">
                <span>Ngũ hổ trấn ải</span>
                <strong>Chọn đối thủ</strong>
              </div>
              <div className="level-list">
                {LEVEL_COPY.map((item) => {
                  const locked = item.level > progress.unlockedLevel;
                  const cleared = progress.clearedLevels.includes(item.level);
                  return (
                    <button
                      type="button"
                      className={`level-item${level === item.level ? " is-active" : ""}${locked ? " is-locked" : ""}`}
                      disabled={locked}
                      onClick={() => selectLevel(item.level)}
                      key={item.level}
                    >
                      <span className="level-medallion">{locked ? "封" : item.level}</span>
                      <span className="level-copy">
                        <strong>{item.shortName}</strong>
                        <small>{item.epithet}</small>
                        <em>{item.behavior}</em>
                      </span>
                      <span className="level-reward">{cleared ? "Đã hạ" : `+${item.level}`}</span>
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="room-card">
              <div className="rail-heading">
                <span>Phòng giao hữu</span>
                <strong>{roomId}</strong>
              </div>
              <div className={`connection-state state-${roomStatus}`}>
                <span aria-hidden="true" />
                {roomStatus === "connected"
                  ? "Đã có đối thủ online"
                  : roomStatus === "error"
                    ? "Không thể kết nối phòng"
                  : roomStatus === "unsupported"
                    ? "Trình duyệt không hỗ trợ phòng local"
                    : roomNameReady
                      ? "Đang chờ đối thủ nhập tên và vào phòng"
                      : "Đang chuẩn bị phòng"}
              </div>
              <p>
                Bạn là <b>{playerDisplayName}</b>, cầm quân <b>{roomSeat === "red" ? "Đỏ" : roomSeat === "black" ? "Đen" : "khán giả"}</b>.
              </p>
              <p className="room-roster">
                <span>Đỏ: <b>{roomPlayers.red}</b></span>
                <span>Đen: <b>{roomPlayers.black ?? "Chờ khách"}</b></span>
              </p>
              <label htmlFor="room-link">Link mời bạn</label>
              <div className="invite-box">
                <input id="room-link" value={roomUrl} readOnly />
                <button type="button" onClick={() => void copyRoomLink()}>
                  {copied ? "Đã chép" : "Sao chép"}
                </button>
              </div>
              <p className="local-note">
                {roomError ?? roomActionError ?? (isSupabaseRoomConfigured()
                  ? "Phòng online: gửi link này cho bạn bè trên thiết bị khác."
                  : "Bản local: mở link này trong tab thứ hai trên cùng máy để thử realtime.")}
              </p>
            </div>
          )}
          <div className="rail-footer">
            <span>Luật nhanh</span>
            <p>Đỏ đi trước. Hòa bí tính là thua. Không được để hai Tướng nhìn thẳng nhau.</p>
          </div>
        </aside>

        <section className="board-stage" aria-label="Khu vực thi đấu">
          <div className="battle-status">
            <div
              className={`fighter-avatar fighter-player${playerHasTurn ? " is-turn" : ""}`}
              title={playerRole}
            >
              <Image
                src="/avatars/player-red.png"
                alt="Avatar người chơi Tam Quốc"
                width={56}
                height={56}
                priority
              />
               <span>{playerDisplayName}</span>
            </div>
            <div className="battle-copy">
              <span>{mode === "campaign" ? `Ải ${level} · ${AI_PROFILES[level].name}` : `Phòng ${roomId}`}</span>
              <strong>{hydrated ? turnLabel : "Đang khởi tạo bàn cờ…"}</strong>
            </div>
            <div
              className={`fighter-avatar fighter-machine${opponentHasTurn ? " is-turn" : ""}`}
              title={
                mode === "campaign"
                  ? `Máy · ${AI_PROFILES[level].name}`
                  : roomSeat === "spectator"
                    ? "Đối thủ trong phòng"
                    : `Đối thủ · phe ${roomSeat === "black" ? "Đỏ" : "Đen"}`
              }
            >
              <Image
                src="/avatars/ai-strategist.png"
                alt={mode === "campaign" ? `Avatar máy ${AI_PROFILES[level].name}` : "Avatar đối thủ Tam Quốc"}
                width={56}
                height={56}
              />
              <span>{opponentDisplayName}</span>
            </div>
            {aiTaunt ? (
              <div className="ai-taunt-bubble" key={aiTaunt.id} role="status" aria-live="polite">
                <span aria-hidden="true">{aiTaunt.icon}</span>
                <p>{aiTaunt.text}</p>
              </div>
            ) : null}
            <button
              type="button"
              className="new-game-button"
              onClick={resetGame}
              disabled={mode === "room" && roomSeat !== "red"}
            >
              {mode === "room" && roomSeat !== "red" ? "Chờ chủ phòng" : "Ván mới"}
            </button>
          </div>

          <div className="board-wrap">
            <XiangqiBoard
              state={game}
              selected={selected}
              legalMoves={legalMoves}
              lastMove={lastMove}
              captureAt={captureAt}
              flipped={flipped}
              disabled={!hydrated || !canMove || Boolean(status.winner)}
              onSquareClick={handleSquareClick}
            />

            {status.phase === "check" ? (
              <div className="check-banner" key={`check-${game.ply}`} role="status">
                <span>Chiếu Tướng!</span>
              </div>
            ) : null}

            {status.winner ? (
              <div className="result-overlay" role="dialog" aria-modal="true" aria-label="Kết quả ván cờ">
                <div className="result-panel">
                  <span className="result-seal">{status.winner === "red" ? "勝" : "敗"}</span>
                  <h2>{resultTitle(game)}</h2>
                  <p>
                    {status.winner === "red" && mode === "campaign"
                      ? `Nhận ${level} điểm. ${level < 5 ? `Ải ${level + 1} đã được mở.` : "Bạn đã phá đảo Ngũ Ải."}`
                      : "Chỉnh lại trận pháp rồi tái đấu ngay."}
                  </p>
                  <button
                    type="button"
                    className="primary-button"
                    onClick={resetGame}
                    disabled={mode === "room" && roomSeat !== "red"}
                  >
                    {mode === "room" && roomSeat !== "red" ? "Chờ chủ phòng" : "Tái đấu"}
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          <div
            className={`ai-readout${selected ? " is-move-hint" : ""}`}
            aria-live="polite"
            aria-atomic="true"
          >
            <span
              className={
                selected
                  ? "thinking-mark is-move-hint"
                  : thinking
                    ? "thinking-mark is-active"
                    : "thinking-mark"
              }
              aria-hidden="true"
            />
            <p>
              <strong>{selected ? "Gợi ý nước đi" : thinking ? "Đang suy tính" : "Máy phân tích"}</strong>
              <small>
                {selected
                  ? legalMoveHint
                  : mode === "campaign"
                    ? aiDetails
                    : roomStatus === "connected"
                      ? isSupabaseRoomConfigured()
                        ? "Supabase Realtime đang đồng bộ hai người chơi"
                        : "Đồng bộ giữa hai tab"
                      : roomStatus === "error"
                        ? roomError ?? "Không thể kết nối phòng"
                      : roomStatus === "unsupported"
                        ? "Hãy dùng trình duyệt hỗ trợ BroadcastChannel"
                        : "Chờ kết nối"}
              </small>
            </p>
          </div>
        </section>

        <aside className="side-panel">
          <div className="panel-tabs" role="tablist" aria-label="Thông tin ván cờ">
            <button
              type="button"
              role="tab"
              aria-selected={sideTab === "moves"}
              className={sideTab === "moves" ? "is-active" : ""}
              onClick={() => setSideTab("moves")}
            >
              Nước đi <span>{game.history.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sideTab === "chat"}
              className={sideTab === "chat" ? "is-active" : ""}
              onClick={() => setSideTab("chat")}
            >
              Chat <span>{messages.length}</span>
            </button>
          </div>

          {sideTab === "moves" ? (
            <div className="move-history" role="tabpanel">
              {game.history.length === 0 ? (
                <div className="empty-panel">
                  <span>棋</span>
                  <strong>Chưa khai cuộc</strong>
                  <p>Nước đi sẽ được ghi theo ký pháp Cờ Tướng Việt Nam.</p>
                </div>
              ) : (
                <ol>
                  {Array.from({ length: Math.ceil(game.history.length / 2) }, (_, row) => {
                    const red = game.history[row * 2];
                    const black = game.history[row * 2 + 1];
                    return (
                      <li key={row}>
                        <b>{row + 1}</b>
                        <span>{red?.notation ?? ""}</span>
                        <span>{black?.notation ?? "..."}</span>
                      </li>
                    );
                  }).reverse()}
                </ol>
              )}
            </div>
          ) : (
            <div className="chat-panel" role="tabpanel">
              <div className="chat-stream" aria-live="polite">
                {messages.map((message) => (
                  <div className={`chat-message message-${message.author}`} key={message.id}>
                    <small>{message.author === "you" ? "Bạn" : message.author === "opponent" ? "Đối thủ" : "Quân sư"}</small>
                    <p>{message.text}</p>
                  </div>
                ))}
              </div>
              <form className="chat-compose" onSubmit={submitChat}>
                <input
                  aria-label="Tin nhắn phòng đấu"
                  value={chatDraft}
                  onChange={(event) => setChatDraft(event.target.value)}
                  placeholder="Nhắn đối thủ…"
                  maxLength={ROOM_CHAT_MAX_LENGTH}
                  disabled={mode === "room" && roomStatus !== "connected"}
                />
                <button
                  type="submit"
                  disabled={
                    !parseRoomChatText(chatDraft) ||
                    (mode === "room" && roomStatus !== "connected")
                  }
                >
                  Gửi
                </button>
              </form>
              <div className="sticker-bar" aria-label="Gửi sticker">
                {STICKERS.map((sticker) => (
                  <button
                    type="button"
                    onClick={() => sendSticker(sticker)}
                    key={sticker}
                    aria-label={`Gửi ${sticker}`}
                    disabled={mode === "room" && roomStatus !== "connected"}
                  >
                    {sticker}
                  </button>
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>

      <footer className="creator-signature" aria-label="Dấu ký tên Cường Bro">
        <span aria-hidden="true">印</span>
        <strong>Cường Bro</strong>
      </footer>

      {nameDialog ? (
        <div className="name-gate-backdrop">
          <form
            className="name-gate"
            role="dialog"
            aria-modal="true"
            aria-labelledby="room-name-title"
            onSubmit={(event) => void submitName(event)}
          >
            <span className="name-gate-seal" aria-hidden="true">名</span>
            <p className="eyebrow">{nameDialog === "create" ? "Mở bàn giao hữu" : "Vào phòng giao hữu"}</p>
            <h1 id="room-name-title">
              {nameDialog === "create" ? "Chủ phòng, bro tên gì?" : "Khách, bro tên gì?"}
            </h1>
            <p className="name-gate-copy">
              Tên này sẽ hiện trên bàn cờ để hai người nhận ra nhau.
            </p>
            <label htmlFor="player-name">Tên hiển thị</label>
            <input
              id="player-name"
              name="player-name"
              value={nameDraft}
              onChange={(event) => {
                setNameDraft(event.target.value);
                if (nameError) setNameError(null);
              }}
              maxLength={PLAYER_NAME_MAX_LENGTH}
              autoComplete="nickname"
              autoFocus
              placeholder="Ví dụ: Cường Bro"
              aria-invalid={Boolean(nameError)}
              aria-describedby={nameError ? "player-name-error" : "player-name-help"}
            />
            <small id="player-name-help">1–{PLAYER_NAME_MAX_LENGTH} ký tự</small>
            {nameError ? <p className="name-gate-error" id="player-name-error">{nameError}</p> : null}
            <div className="name-gate-actions">
              {nameDialog === "create" ? (
                <button
                  type="button"
                  className="name-gate-cancel"
                  onClick={() => setNameDialog(null)}
                  disabled={savingName}
                >
                  Để sau
                </button>
              ) : (
                <Link className="name-gate-cancel" href="/" onClick={() => setNameDialog(null)}>
                  Về trang đầu
                </Link>
              )}
              <button type="submit" className="primary-button" disabled={savingName}>
                {savingName ? "Đang vào…" : nameDialog === "create" ? "Tạo phòng" : "Vào phòng"}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </main>
  );
}
