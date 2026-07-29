"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocalRoom } from "@/hooks/useLocalRoom";
import {
  compareRoomRevision,
  roomRevision,
  shouldAcceptRoomRevision,
  shouldDeliverRoomRevision,
  type RoomRevision,
} from "@/lib/rooms/realtime";
import {
  type OnlineRoomGameBroadcast,
  type OnlineRoomGameRow,
  type OnlineRoomMessageBroadcast,
  type OnlineRoomMessageRow,
  type OnlineRoomSession,
  type RoomConnectionStatus,
  type RoomEnvelope,
  type RoomPayload,
  type RoomPlayers,
  type RoomSeat,
} from "@/lib/rooms/types";
import {
  getBrowserSupabase,
  getRoomAuth,
  isSupabaseRoomConfigured,
  roomApi,
} from "@/lib/supabase/client";

const EMPTY_PLAYERS: RoomPlayers = {
  red: "Chủ phòng",
  black: null,
};

function messageId(prefix: string): string {
  const suffix = typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}:${suffix}`;
}

function connectionStatus(hasOpponent: boolean): RoomConnectionStatus {
  return hasOpponent ? "connected" : "waiting";
}

type SnapshotResult = "rejected" | "same" | "delivered";

function useSupabaseRoom(roomToken: string | undefined, playerName: string | undefined) {
  const [seat, setSeat] = useState<RoomSeat>("spectator");
  const [status, setStatus] = useState<RoomConnectionStatus>("waiting");
  const [lastMessage, setLastMessage] = useState<RoomEnvelope | null>(null);
  const [players, setPlayers] = useState<RoomPlayers>(EMPTY_PLAYERS);
  const [error, setError] = useState<string | null>(null);
  const userIdRef = useRef("");
  const seenChatIdsRef = useRef(new Set<string>());
  const revisionRef = useRef<RoomRevision | null>(null);
  const deliverySequenceRef = useRef(0);
  const activeRoomKeyRef = useRef("");
  const refreshInFlightRef = useRef<{
    roomKey: string;
    promise: Promise<OnlineRoomSession>;
  } | null>(null);
  const normalizedName = playerName?.trim() ?? "";
  const activeRoomKey = roomToken && normalizedName
    ? `${roomToken}\u0000${normalizedName}`
    : "";

  useEffect(() => {
    activeRoomKeyRef.current = activeRoomKey;
  }, [activeRoomKey]);

  const applyAuthoritativeState = useCallback((
    gameId: string,
    version: number | string,
    lastAction: OnlineRoomSession["lastAction"],
    state: OnlineRoomSession["state"],
    expectedRoomKey: string,
    forceReplace = false,
  ): SnapshotResult => {
    if (!expectedRoomKey || activeRoomKeyRef.current !== expectedRoomKey) return "rejected";

    const incoming = roomRevision(gameId, version, lastAction);
    if (!incoming) return "rejected";
    const order = compareRoomRevision(revisionRef.current, incoming);
    if (!shouldAcceptRoomRevision(order)) return "rejected";
    if (!shouldDeliverRoomRevision(order, forceReplace)) return "same";

    if (order !== "same") revisionRef.current = incoming;
    const delivery = ++deliverySequenceRef.current;
    setLastMessage({
      // A forced same-version correction needs a fresh id; GameApp deliberately
      // ignores already processed envelopes.
      id: `game:${gameId}:${incoming.version}:${lastAction}:${delivery}`,
      payload: forceReplace || order === "new-game" || lastAction === "reset"
        ? { type: "reset", state }
        : { type: "sync", state },
    });
    return "delivered";
  }, []);

  const emitSession = useCallback((
    session: OnlineRoomSession,
    expectedRoomKey: string,
    forceReplace = false,
  ): boolean => {
    const result = applyAuthoritativeState(
      session.gameId,
      session.version,
      session.lastAction,
      session.state,
      expectedRoomKey,
      forceReplace,
    );
    if (result === "rejected") return false;

    // Metadata follows the same ordering gate as the board. Otherwise a slow
    // waiting-room response can overwrite a newer connected snapshot.
    setError(null);
    setSeat(session.seat);
    setStatus(connectionStatus(session.hasOpponent));
    setPlayers(session.players ?? EMPTY_PLAYERS);
    return true;
  }, [applyAuthoritativeState]);

  const emitChatMessage = useCallback((
    message: OnlineRoomMessageRow,
    expectedRoomKey: string,
  ): void => {
    if (
      activeRoomKeyRef.current !== expectedRoomKey ||
      message.game_id !== revisionRef.current?.gameId ||
      message.sender_id === userIdRef.current ||
      seenChatIdsRef.current.has(message.id)
    ) return;

    seenChatIdsRef.current.add(message.id);
    // Bound the dedupe cache for spectators who leave a room open all day.
    if (seenChatIdsRef.current.size > 100) {
      const oldest = seenChatIdsRef.current.values().next().value;
      if (oldest) seenChatIdsRef.current.delete(oldest);
    }
    setLastMessage({ id: `chat:${message.id}`, payload: { type: "chat", text: message.text } });
  }, []);

  const refresh = useCallback(async (forceReplace = false) => {
    if (!roomToken || !normalizedName || !activeRoomKey) return null;

    let inFlight = refreshInFlightRef.current;
    if (!inFlight || inFlight.roomKey !== activeRoomKey) {
      inFlight = {
        roomKey: activeRoomKey,
        promise: roomApi<OnlineRoomSession>("/api/rooms/join", {
          token: roomToken,
          name: normalizedName,
        }),
      };
      refreshInFlightRef.current = inFlight;
    }

    try {
      const session = await inFlight.promise;
      emitSession(session, activeRoomKey, forceReplace);
      return activeRoomKeyRef.current === activeRoomKey ? session : null;
    } finally {
      if (refreshInFlightRef.current === inFlight) refreshInFlightRef.current = null;
    }
  }, [activeRoomKey, emitSession, normalizedName, roomToken]);

  useEffect(() => {
    if (!roomToken || !normalizedName) {
      return;
    }

    let disposed = false;
    let changesChannel: ReturnType<ReturnType<typeof getBrowserSupabase>["channel"]> | null = null;
    let broadcastChannel: ReturnType<ReturnType<typeof getBrowserSupabase>["channel"]> | null = null;
    const effectRoomKey = activeRoomKey;

    const isActive = () => !disposed && activeRoomKeyRef.current === effectRoomKey;

    const reportError = (reason: unknown, fallback: string) => {
      if (!isActive()) return;
      setError(reason instanceof Error ? reason.message : fallback);
    };

    const refreshRoom = (fallback: string) => {
      void refresh()
        .catch((reason: unknown) => reportError(reason, fallback));
    };

    /** Apply an authoritative game row without making another HTTP request. */
    const applyGameRow = (row: OnlineRoomGameRow) => {
      if (!isActive()) return;
      const result = applyAuthoritativeState(
        row.id,
        row.version,
        row.last_action,
        row.state,
        effectRoomKey,
      );
      if (result === "rejected") return;
      setStatus(connectionStatus(Boolean(row.black_user_id)));

      // A join changes the roster in a separate table. Refresh only for that
      // case; moves and resets now paint directly from the Realtime payload.
      if (result === "delivered" && row.last_action === "join") {
        refreshRoom("Không thể đồng bộ tên người chơi.");
      }
    };

    void (async () => {
      try {
        const auth = await getRoomAuth();
        if (!isActive()) return;
        userIdRef.current = auth.userId;
        const session = await refresh();
        if (!session || !isActive()) return;

        const supabase = getBrowserSupabase();
        // Private Broadcast is the low-latency path. The database trigger
        // emits a compact authoritative snapshot on this topic. Keep the
        // public Postgres Changes channel below as a compatibility fallback
        // for projects that have not applied the broadcast migration yet.
        await supabase.realtime.setAuth();
        if (!isActive()) return;

        broadcastChannel = supabase
          .channel(`xiangqi-room:${session.gameId}`, { config: { private: true } })
          .on("broadcast", { event: "game-update" }, (message) => {
            if (!isActive()) return;
            const broadcast = message.payload as Partial<OnlineRoomGameBroadcast> | null;
            if (
              !broadcast ||
              broadcast.game_id !== session.gameId ||
              !broadcast.state ||
              broadcast.version === undefined ||
              !broadcast.status ||
              broadcast.black_user_id === undefined ||
              !broadcast.last_action
            ) return;
            applyGameRow({
              id: broadcast.game_id,
              state: broadcast.state,
              version: broadcast.version,
              status: broadcast.status,
              black_user_id: broadcast.black_user_id,
              last_action: broadcast.last_action,
            });
          })
          .on("broadcast", { event: "chat-message" }, (message) => {
            if (!isActive()) return;
            const broadcast = message.payload as Partial<OnlineRoomMessageBroadcast> | null;
            if (
              !broadcast ||
              typeof broadcast.id !== "string" ||
              broadcast.game_id !== session.gameId ||
              typeof broadcast.sender_id !== "string" ||
              typeof broadcast.text !== "string" ||
              typeof broadcast.created_at !== "string"
            ) return;
            emitChatMessage(broadcast as OnlineRoomMessageBroadcast, effectRoomKey);
          })
          .subscribe(() => {
            // If the optional private Broadcast policy is not present yet,
            // Postgres Changes still keeps the room functional below.
          });

        changesChannel = supabase
          .channel(`xiangqi-room:${session.gameId}:${messageId("connection")}`)
          .on(
            "postgres_changes",
            {
              event: "UPDATE",
              schema: "public",
              table: "xiangqi_games",
              filter: `id=eq.${session.gameId}`,
            },
            (payload) => {
              if (!isActive()) return;
              const row = payload.new as OnlineRoomGameRow;
              applyGameRow(row);
            },
          )
          .on(
            "postgres_changes",
            {
              event: "INSERT",
              schema: "public",
              table: "xiangqi_room_messages",
              filter: `game_id=eq.${session.gameId}`,
            },
            (payload) => {
              if (!isActive()) return;
              const row = payload.new as OnlineRoomMessageRow;
              emitChatMessage(row, effectRoomKey);
            },
          )
          .subscribe((subscriptionStatus) => {
            if (!isActive()) return;
            if (subscriptionStatus === "SUBSCRIBED") {
              // Close the snapshot -> subscribe race once. Realtime handles
              // reconnects and calls this callback again, so a 3-second poll
              // is unnecessary load on the full join endpoint.
              refreshRoom("Không thể đồng bộ phòng.");
            } else if (subscriptionStatus === "CHANNEL_ERROR" || subscriptionStatus === "TIMED_OUT") {
              setError("Mất kết nối Realtime; đang thử đồng bộ lại.");
            }
          });

      } catch (reason) {
        if (!isActive()) return;
        setStatus("error");
        setError(reason instanceof Error ? reason.message : "Không thể vào phòng online.");
      }
    })();

    return () => {
      disposed = true;
      const supabase = getBrowserSupabase();
      if (changesChannel) void supabase.removeChannel(changesChannel);
      if (broadcastChannel) void supabase.removeChannel(broadcastChannel);
    };
  }, [activeRoomKey, applyAuthoritativeState, emitChatMessage, normalizedName, refresh, roomToken]);

  const send = useCallback((payload: RoomPayload) => {
    if (!roomToken || !normalizedName) return;
    const requestRoomKey = activeRoomKey;
    void (async () => {
      try {
        if (activeRoomKeyRef.current === requestRoomKey) setError(null);
        if (payload.type === "move") {
          const session = await roomApi<OnlineRoomSession>("/api/rooms/move", {
            token: roomToken,
            move: payload.move,
            expectedPly: payload.expectedPly,
          });
          emitSession(session, requestRoomKey);
        } else if (payload.type === "reset") {
          const session = await roomApi<OnlineRoomSession>("/api/rooms/reset", {
            token: roomToken,
          });
          emitSession(session, requestRoomKey);
        } else if (payload.type === "chat") {
          await roomApi("/api/rooms/chat", { token: roomToken, text: payload.text });
        } else if (payload.type === "sync-request" || payload.type === "sync") {
          // Online rooms never trust a state sent by another browser. A
          // sync request (including the local-room compatibility payload)
          // fetches the authoritative snapshot and forces delivery even when
          // its version is unchanged.
          await refresh(true);
        }
      } catch (reason) {
        if (activeRoomKeyRef.current === requestRoomKey) {
          setError(reason instanceof Error ? reason.message : "Thao tác phòng thất bại.");
        }
        if (payload.type === "move" || payload.type === "reset") {
          await refresh(true).catch(() => undefined);
        }
      }
    })();
  }, [activeRoomKey, emitSession, normalizedName, refresh, roomToken]);

  return { seat, status, lastMessage, send, error, players };
}

export function useRoom(roomToken: string | undefined, playerName?: string) {
  const online = isSupabaseRoomConfigured();
  const localRoom = useLocalRoom(online ? undefined : roomToken, playerName);
  const supabaseRoom = useSupabaseRoom(online ? roomToken : undefined, playerName);
  return online
    ? supabaseRoom
    : {
        ...localRoom,
        players: localRoom.players,
        error: null as string | null,
      };
}

export async function createRoomInvite(name: string): Promise<string> {
  if (!isSupabaseRoomConfigured()) {
    return messageId("local").replaceAll(":", "").replaceAll("-", "").slice(0, 12);
  }
  const created = await roomApi<{ token: string }>("/api/rooms", { name });
  return created.token;
}

export { isSupabaseRoomConfigured };
