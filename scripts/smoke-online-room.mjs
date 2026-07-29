import { readFile } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";

const values = Object.fromEntries(
  (await readFile(".env.local", "utf8"))
    .split(/\r?\n/)
    .filter((line) => line && !line.startsWith("#") && line.includes("="))
    .map((line) => {
      const separator = line.indexOf("=");
      return [line.slice(0, separator), line.slice(separator + 1)];
    }),
);

const baseUrl = process.env.ROOM_SMOKE_BASE_URL ?? "http://127.0.0.1:3100";
const supabaseUrl = values.NEXT_PUBLIC_SUPABASE_URL;
const publishableKey = values.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const secretKey = values.SUPABASE_SECRET_KEY;

if (!supabaseUrl || !publishableKey || !secretKey) {
  throw new Error("Thiếu Supabase env trong .env.local.");
}

const admin = createClient(supabaseUrl, secretKey, {
  auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
});
const createdUsers = [];
let createdGameId = null;
let realtimeChannel = null;
let redClient = null;

function publicClient() {
  return createClient(supabaseUrl, publishableKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
}

async function anonymousPlayer() {
  const client = publicClient();
  const { data, error } = await client.auth.signInAnonymously();
  if (error || !data.session) throw error ?? new Error("Anonymous sign-in failed.");
  createdUsers.push(data.session.user.id);
  return { client, token: data.session.access_token };
}

async function roomRequest(path, token, body = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  return { status: response.status, data };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function withTimeout(promise, label, milliseconds = 12_000) {
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      setTimeout(() => reject(new Error(`${label} timed out.`)), milliseconds);
    }),
  ]);
}

const summary = {};

try {
  const red = await anonymousPlayer();
  const black = await anonymousPlayer();
  const spectator = await anonymousPlayer();
  redClient = red.client;

  const created = await roomRequest("/api/rooms", red.token, { name: "Red smoke" });
  assert(created.status === 201, `Create room returned ${created.status}: ${created.data?.error ?? "unknown error"}.`);
  assert(created.data?.seat === "red", "Creator did not receive the red seat.");
  assert(created.data?.players?.red === "Red smoke", "Creator name was not persisted.");
  createdGameId = created.data.gameId;
  const roomToken = created.data.token;

  const joined = await roomRequest("/api/rooms/join", black.token, {
    token: roomToken,
    name: "Black smoke",
  });
  assert(joined.status === 200, `Join room returned ${joined.status}.`);
  assert(joined.data?.seat === "black", "Second player did not receive the black seat.");
  assert(joined.data?.hasOpponent === true, "Room did not become active after Black joined.");
  assert(joined.data?.players?.black === "Black smoke", "Guest name was not persisted.");

  let resolveRealtime;
  let resolveBroadcastGame;
  let resolveBroadcastChat;
  const realtimeUpdate = new Promise((resolve) => {
    resolveRealtime = resolve;
  });
  const broadcastGameUpdate = new Promise((resolve) => {
    resolveBroadcastGame = resolve;
  });
  const broadcastChatMessage = new Promise((resolve) => {
    resolveBroadcastChat = resolve;
  });
  await redClient.realtime.setAuth();
  const subscribed = new Promise((resolve, reject) => {
    realtimeChannel = redClient
      .channel(`xiangqi-room:${createdGameId}`, { config: { private: true } })
      .on("broadcast", { event: "game-update" }, (message) => {
        resolveBroadcastGame(message.payload);
      })
      .on("broadcast", { event: "chat-message" }, (message) => {
        resolveBroadcastChat(message.payload);
      })
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "xiangqi_games",
          filter: `id=eq.${createdGameId}`,
        },
        (payload) => resolveRealtime(payload),
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") resolve();
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          reject(new Error(`Realtime subscription failed: ${status}.`));
        }
      });
  });
  await withTimeout(subscribed, "Realtime subscribe");

  const redMove = await roomRequest("/api/rooms/move", red.token, {
    token: roomToken,
    expectedPly: 0,
    move: { from: { x: 0, y: 6 }, to: { x: 0, y: 5 } },
  });
  assert(redMove.status === 200, `Red move returned ${redMove.status}.`);
  assert(redMove.data?.state?.ply === 1, "Red move was not persisted at ply 1.");
  const [postgresPayload, broadcastPayload] = await withTimeout(
    Promise.all([realtimeUpdate, broadcastGameUpdate]),
    "Realtime game update",
  );
  assert(postgresPayload?.new?.version === redMove.data?.version, "Postgres Changes returned the wrong version.");
  assert(broadcastPayload?.game_id === createdGameId, "Broadcast used the wrong room topic/payload.");
  assert(broadcastPayload?.version === redMove.data?.version, "Broadcast returned the wrong game version.");
  assert(broadcastPayload?.state?.ply === 1, "Broadcast did not include the authoritative board.");

  const blackMove = await roomRequest("/api/rooms/move", black.token, {
    token: roomToken,
    expectedPly: 1,
    move: { from: { x: 0, y: 3 }, to: { x: 0, y: 4 } },
  });
  assert(blackMove.status === 200, `Black move returned ${blackMove.status}.`);
  assert(blackMove.data?.state?.ply === 2, "Black move was not persisted at ply 2.");

  const outOfTurn = await roomRequest("/api/rooms/move", black.token, {
    token: roomToken,
    expectedPly: 2,
    move: { from: { x: 2, y: 3 }, to: { x: 2, y: 4 } },
  });
  assert(outOfTurn.status === 403, "Server accepted an out-of-turn move.");

  const watched = await roomRequest("/api/rooms/join", spectator.token, {
    token: roomToken,
    name: "Spectator smoke",
  });
  assert(watched.status === 200 && watched.data?.seat === "spectator", "Third user was not a spectator.");
  const spectatorMove = await roomRequest("/api/rooms/move", spectator.token, {
    token: roomToken,
    expectedPly: 2,
    move: { from: { x: 0, y: 6 }, to: { x: 0, y: 5 } },
  });
  assert(spectatorMove.status === 403, "Server accepted a spectator move.");

  const chat = await roomRequest("/api/rooms/chat", black.token, { token: roomToken, text: "😂" });
  assert(chat.status === 201, `Room chat returned ${chat.status}.`);
  const broadcastChat = await withTimeout(broadcastChatMessage, "Realtime chat message");
  assert(broadcastChat?.id === chat.data?.id, "Broadcast chat did not match the persisted message.");
  assert(broadcastChat?.text === "😂", "Broadcast chat returned the wrong sticker.");

  const forbiddenReset = await roomRequest("/api/rooms/reset", black.token, { token: roomToken });
  assert(forbiddenReset.status === 403, "Black was allowed to reset the room.");
  const reset = await roomRequest("/api/rooms/reset", red.token, { token: roomToken });
  assert(reset.status === 200 && reset.data?.state?.ply === 0, "Red could not reset the room.");

  const { data: visibleGames, error: visibleError } = await red.client
    .from("xiangqi_games")
    .select("id,version")
    .eq("id", createdGameId);
  assert(!visibleError && visibleGames?.length === 1, "RLS hid the member's own game.");

  const unauthenticated = publicClient();
  const publicRead = await unauthenticated.from("xiangqi_games").select("id").eq("id", createdGameId);
  assert(Boolean(publicRead.error) || publicRead.data?.length === 0, "Unauthenticated client bypassed RLS.");

  Object.assign(summary, {
    anonymousAuth: "ok",
    seats: [created.data.seat, joined.data.seat, watched.data.seat],
    authoritativeMoves: "ok",
    realtime: "broadcast + postgres fallback ok",
    chat: "broadcast ok",
    rls: "ok",
    resetAuthorization: "ok",
  });
  console.log(JSON.stringify(summary, null, 2));
} finally {
  if (redClient && realtimeChannel) await redClient.removeChannel(realtimeChannel);
  if (createdGameId) await admin.from("xiangqi_games").delete().eq("id", createdGameId);
  for (const userId of createdUsers) {
    await admin.auth.admin.deleteUser(userId).catch(() => undefined);
  }
}
