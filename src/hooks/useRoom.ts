"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocalRoom } from "@/hooks/useLocalRoom";
import {
  type OnlineRoomGameRow,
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

function useSupabaseRoom(roomToken: string | undefined, playerName: string | undefined) {
  const [seat, setSeat] = useState<RoomSeat>("spectator");
  const [status, setStatus] = useState<RoomConnectionStatus>("waiting");
  const [lastMessage, setLastMessage] = useState<RoomEnvelope | null>(null);
  const [players, setPlayers] = useState<RoomPlayers>(EMPTY_PLAYERS);
  const [error, setError] = useState<string | null>(null);
  const userIdRef = useRef("");
  const normalizedName = playerName?.trim() ?? "";

  const emitSession = useCallback((session: OnlineRoomSession, forceReplace = false) => {
    setError(null);
    setSeat(session.seat);
    setStatus(connectionStatus(session.hasOpponent));
    setPlayers(session.players ?? EMPTY_PLAYERS);
    setLastMessage({
      id: `game:${session.gameId}:${session.version}:${session.lastAction}`,
      payload: forceReplace || session.lastAction === "reset"
        ? { type: "reset", state: session.state }
        : { type: "sync", state: session.state },
    });
  }, []);

  const refresh = useCallback(async (forceReplace = false) => {
    if (!roomToken || !normalizedName) return null;
    const session = await roomApi<OnlineRoomSession>("/api/rooms/join", {
      token: roomToken,
      name: normalizedName,
    });
    emitSession(session, forceReplace);
    return session;
  }, [emitSession, normalizedName, roomToken]);

  useEffect(() => {
    if (!roomToken || !normalizedName) {
      return;
    }

    let disposed = false;
    let channel: ReturnType<ReturnType<typeof getBrowserSupabase>["channel"]> | null = null;
    let pollTimer: number | null = null;

    const reportError = (reason: unknown, fallback: string) => {
      if (disposed) return;
      setError(reason instanceof Error ? reason.message : fallback);
    };

    const refreshRoom = (fallback: string) => {
      void refresh()
        .then((nextSession) => {
          if (nextSession?.hasOpponent && pollTimer !== null) {
            window.clearInterval(pollTimer);
            pollTimer = null;
          }
        })
        .catch((reason: unknown) => reportError(reason, fallback));
    };

    void (async () => {
      try {
        const auth = await getRoomAuth();
        if (disposed) return;
        userIdRef.current = auth.userId;
        const session = await roomApi<OnlineRoomSession>("/api/rooms/join", {
          token: roomToken,
          name: normalizedName,
        });
        if (disposed) return;
        emitSession(session);

        const supabase = getBrowserSupabase();
        channel = supabase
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
              if (disposed) return;
              const row = payload.new as OnlineRoomGameRow;
              // The game row contains state and seat occupancy, while names
              // live on membership rows. Refreshing the session keeps both in
              // sync when the guest joins or changes their name.
              setStatus(connectionStatus(Boolean(row.black_user_id)));
              refreshRoom("Không thể đồng bộ tên người chơi.");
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
              if (disposed) return;
              const row = payload.new as OnlineRoomMessageRow;
              if (row.sender_id === userIdRef.current) return;
              setLastMessage({ id: `chat:${row.id}`, payload: { type: "chat", text: row.text } });
            },
          )
          .subscribe((subscriptionStatus) => {
            if (disposed) return;
            if (subscriptionStatus === "SUBSCRIBED") {
              refreshRoom("Không thể đồng bộ phòng.");
            } else if (subscriptionStatus === "CHANNEL_ERROR" || subscriptionStatus === "TIMED_OUT") {
              setError("Mất kết nối Realtime; đang thử đồng bộ lại.");
            }
          });

        // Realtime can be delayed by a sleeping tab or a restrictive network.
        // Polling the authoritative join endpoint also makes the waiting →
        // connected transition reliable for the host.
        if (!session.hasOpponent) {
          pollTimer = window.setInterval(() => {
            refreshRoom("Không thể đồng bộ phòng.");
          }, 3_000);
        }
      } catch (reason) {
        if (disposed) return;
        setStatus("error");
        setError(reason instanceof Error ? reason.message : "Không thể vào phòng online.");
      }
    })();

    return () => {
      disposed = true;
      if (pollTimer !== null) window.clearInterval(pollTimer);
      if (channel) void getBrowserSupabase().removeChannel(channel);
    };
  }, [emitSession, normalizedName, refresh, roomToken]);

  const send = useCallback((payload: RoomPayload) => {
    if (!roomToken || !normalizedName) return;
    void (async () => {
      try {
        setError(null);
        if (payload.type === "move") {
          const session = await roomApi<OnlineRoomSession>("/api/rooms/move", {
            token: roomToken,
            move: payload.move,
            expectedPly: payload.expectedPly,
          });
          emitSession(session);
        } else if (payload.type === "reset") {
          const session = await roomApi<OnlineRoomSession>("/api/rooms/reset", {
            token: roomToken,
          });
          emitSession(session);
        } else if (payload.type === "chat") {
          await roomApi("/api/rooms/chat", { token: roomToken, text: payload.text });
        } else if (payload.type === "sync-request") {
          await refresh();
        }
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "Thao tác phòng thất bại.");
        if (payload.type === "move" || payload.type === "reset") {
          await refresh(true).catch(() => undefined);
        }
      }
    })();
  }, [emitSession, normalizedName, refresh, roomToken]);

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
