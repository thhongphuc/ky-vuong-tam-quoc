"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GameState, Move } from "@/lib/xiangqi";

export type LocalRoomSeat = "red" | "black" | "spectator";
export type LocalRoomStatus = "waiting" | "connected" | "unsupported";

export type LocalRoomPayload =
  | { type: "hello" }
  | { type: "move"; move: Move; expectedPly: number }
  | { type: "chat"; text: string }
  | { type: "sync-request" }
  | { type: "sync"; state: GameState }
  | { type: "reset"; state: GameState };

interface RoomEnvelope {
  readonly id: string;
  readonly sender: string;
  readonly playerId: string;
  readonly startedAt: number;
  readonly payload: LocalRoomPayload;
  readonly sentAt: number;
}

interface RoomRosterStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function createPlayerId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function connectionPrecedes(
  left: Pick<RoomEnvelope, "sender" | "startedAt">,
  right: Pick<RoomEnvelope, "sender" | "startedAt">,
): boolean {
  return left.startedAt < right.startedAt ||
    (left.startedAt === right.startedAt && left.sender < right.sender);
}

export function claimLocalRoomSeat(
  storage: RoomRosterStorage,
  roomId: string,
  playerId: string,
): LocalRoomSeat {
  const hostKey = `ky-vuong-host:${roomId}`;
  const guestKey = `ky-vuong-guest:${roomId}`;
  const hostId = storage.getItem(hostKey);
  if (hostId === playerId) return "red";
  if (!hostId) {
    storage.setItem(hostKey, playerId);
    if (storage.getItem(hostKey) === playerId) return "red";
  }

  const guestId = storage.getItem(guestKey);
  if (guestId === playerId) return "black";
  if (!guestId) {
    storage.setItem(guestKey, playerId);
    if (storage.getItem(guestKey) === playerId) return "black";
  }
  return "spectator";
}

export function useLocalRoom(roomId: string | undefined) {
  const channelRef = useRef<BroadcastChannel | null>(null);
  const playerIdRef = useRef("");
  const connectionIdRef = useRef("");
  const startedAtRef = useRef(0);
  const [seat, setSeat] = useState<LocalRoomSeat>("spectator");
  const [status, setStatus] = useState<LocalRoomStatus>("waiting");
  const [lastMessage, setLastMessage] = useState<RoomEnvelope | null>(null);

  useEffect(() => {
    if (!roomId || typeof window === "undefined") return;
    const supportsBroadcastChannel = typeof globalThis.BroadcastChannel !== "undefined";
    if (!supportsBroadcastChannel) {
      const unsupportedTimer = window.setTimeout(() => setStatus("unsupported"), 0);
      return () => window.clearTimeout(unsupportedTimer);
    }

    let disposed = false;
    let rotatingIdentity = false;
    let queueTimer: number | null = null;
    const messageQueue: RoomEnvelope[] = [];
    const sessionKey = `ky-vuong-player:${roomId}`;
    const hostKey = `ky-vuong-host:${roomId}`;
    const guestKey = `ky-vuong-guest:${roomId}`;
    const rosterLock = `ky-vuong-roster:${roomId}`;
    let playerId = window.sessionStorage.getItem(sessionKey) ?? createPlayerId();
    window.sessionStorage.setItem(sessionKey, playerId);
    playerIdRef.current = playerId;

    const connectionId = createPlayerId();
    const startedAt = Date.now();
    connectionIdRef.current = connectionId;
    startedAtRef.current = startedAt;

    const channel = new BroadcastChannel(`ky-vuong-room:${roomId}`);
    channelRef.current = channel;

    const post = (payload: LocalRoomPayload) => {
      channel.postMessage({
        id: createPlayerId(),
        sender: connectionId,
        playerId,
        startedAt,
        payload,
        sentAt: Date.now(),
      } satisfies RoomEnvelope);
    };

    const claimSeat = (): LocalRoomSeat =>
      claimLocalRoomSeat(window.localStorage, roomId, playerId);

    const assignSeat = async (announce = false): Promise<LocalRoomSeat> => {
      let nextSeat: LocalRoomSeat;
      if (navigator.locks) {
        nextSeat = await navigator.locks.request(rosterLock, claimSeat);
      } else {
        nextSeat = claimSeat();
      }
      if (!disposed) {
        setSeat(nextSeat);
        if (announce) post({ type: "hello" });
      }
      return nextSeat;
    };

    const drainQueue = () => {
      queueTimer = null;
      const nextMessage = messageQueue.shift();
      if (!nextMessage || disposed) return;
      setLastMessage(nextMessage);
      if (messageQueue.length > 0) {
        queueTimer = window.setTimeout(drainQueue, 0);
      }
    };

    const enqueue = (message: RoomEnvelope) => {
      messageQueue.push(message);
      if (queueTimer === null) queueTimer = window.setTimeout(drainQueue, 0);
    };

    const rotateClonedIdentity = async () => {
      if (rotatingIdentity || disposed) return;
      rotatingIdentity = true;
      playerId = createPlayerId();
      playerIdRef.current = playerId;
      window.sessionStorage.setItem(sessionKey, playerId);
      await assignSeat(true);
      rotatingIdentity = false;
    };

    channel.onmessage = (event: MessageEvent<RoomEnvelope>) => {
      const message = event.data;
      if (!message?.id || !message.payload || message.sender === connectionId) return;

      // A newly opened/duplicated tab can inherit sessionStorage from its opener.
      // Keep the older browsing context on its seat and rotate the clone's identity.
      if (message.playerId === playerId) {
        const remote = { sender: message.sender, startedAt: message.startedAt };
        const local = { sender: connectionId, startedAt };
        if (connectionPrecedes(remote, local)) {
          void rotateClonedIdentity();
        } else if (message.payload.type === "hello") {
          post({ type: "hello" });
        }
        return;
      }

      setStatus("connected");
      enqueue(message);
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key === hostKey || event.key === guestKey) void assignSeat(true);
    };
    window.addEventListener("storage", handleStorage);

    void assignSeat(true);

    return () => {
      disposed = true;
      window.removeEventListener("storage", handleStorage);
      if (queueTimer !== null) window.clearTimeout(queueTimer);
      channel.close();
      if (channelRef.current === channel) channelRef.current = null;
    };
  }, [roomId]);

  const send = useCallback((payload: LocalRoomPayload) => {
    const channel = channelRef.current;
    if (!channel) return;
    channel.postMessage({
      id: createPlayerId(),
      sender: connectionIdRef.current,
      playerId: playerIdRef.current,
      startedAt: startedAtRef.current,
      payload,
      sentAt: Date.now(),
    } satisfies RoomEnvelope);
  }, []);

  return { seat, status, lastMessage, send };
}
