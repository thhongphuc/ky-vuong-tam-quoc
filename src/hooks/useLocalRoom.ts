"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  RoomConnectionStatus,
  RoomEnvelope,
  RoomPayload,
  RoomPlayers,
  RoomSeat,
} from "@/lib/rooms/types";

export type LocalRoomSeat = RoomSeat;
export type LocalRoomStatus = RoomConnectionStatus;
export type LocalRoomPayload = RoomPayload;

interface LocalRoomEnvelope extends RoomEnvelope {
  readonly id: string;
  readonly sender: string;
  readonly playerId: string;
  readonly startedAt: number;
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
  left: Pick<LocalRoomEnvelope, "sender" | "startedAt">,
  right: Pick<LocalRoomEnvelope, "sender" | "startedAt">,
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

export function useLocalRoom(roomId: string | undefined, playerName = "") {
  const channelRef = useRef<BroadcastChannel | null>(null);
  const playerIdRef = useRef("");
  const connectionIdRef = useRef("");
  const startedAtRef = useRef(0);
  const [seat, setSeat] = useState<LocalRoomSeat>("spectator");
  const [status, setStatus] = useState<LocalRoomStatus>("waiting");
  const [lastMessage, setLastMessage] = useState<RoomEnvelope | null>(null);
  const [players, setPlayers] = useState<RoomPlayers>({ red: "Chủ phòng", black: null });

  useEffect(() => {
    if (!roomId || !playerName.trim() || typeof window === "undefined") {
      return;
    }
    const supportsBroadcastChannel = typeof globalThis.BroadcastChannel !== "undefined";
    if (!supportsBroadcastChannel) {
      const unsupportedTimer = window.setTimeout(() => setStatus("unsupported"), 0);
      return () => window.clearTimeout(unsupportedTimer);
    }

    let disposed = false;
    let rotatingIdentity = false;
    let queueTimer: number | null = null;
    const messageQueue: LocalRoomEnvelope[] = [];
    const sessionKey = `ky-vuong-player:${roomId}`;
    const hostKey = `ky-vuong-host:${roomId}`;
    const guestKey = `ky-vuong-guest:${roomId}`;
    const hostNameKey = `ky-vuong-host-name:${roomId}`;
    const guestNameKey = `ky-vuong-guest-name:${roomId}`;
    const rosterLock = `ky-vuong-roster:${roomId}`;
    const displayName = playerName.trim();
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
      } satisfies LocalRoomEnvelope);
    };

    const updateRosterNames = () => {
      const red = window.localStorage.getItem(hostNameKey) ?? "Chủ phòng";
      const black = window.localStorage.getItem(guestNameKey);
      if (!disposed) setPlayers({ red, black });
    };

    const claimSeat = (): LocalRoomSeat => {
      const nextSeat = claimLocalRoomSeat(window.localStorage, roomId, playerId);
      if (nextSeat === "red" && !window.localStorage.getItem(hostNameKey)) {
        window.localStorage.setItem(hostNameKey, displayName);
      } else if (nextSeat === "black" && !window.localStorage.getItem(guestNameKey)) {
        window.localStorage.setItem(guestNameKey, displayName);
      }
      updateRosterNames();
      return nextSeat;
    };

    const assignSeat = async (announce = false): Promise<LocalRoomSeat> => {
      let nextSeat: LocalRoomSeat;
      if (navigator.locks) {
        nextSeat = await navigator.locks.request(rosterLock, claimSeat);
      } else {
        nextSeat = claimSeat();
      }
      if (!disposed) {
        setSeat(nextSeat);
        updateRosterNames();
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

    const enqueue = (message: LocalRoomEnvelope) => {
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

    channel.onmessage = (event: MessageEvent<LocalRoomEnvelope>) => {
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
      if (event.key === hostKey || event.key === guestKey || event.key === hostNameKey || event.key === guestNameKey) {
        void assignSeat(true);
      }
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
  }, [playerName, roomId]);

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
    } satisfies LocalRoomEnvelope);
  }, []);

  return { seat, status, lastMessage, send, players };
}
