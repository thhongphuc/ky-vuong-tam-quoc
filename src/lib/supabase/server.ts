import "server-only";

import { createHmac } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { GameState } from "@/lib/xiangqi";
import type { RoomPlayers, RoomSeat } from "@/lib/rooms/types";
import { isValidRoomToken } from "@/lib/rooms/protocol";

let adminClient: SupabaseClient | null = null;
let verifierClient: SupabaseClient | null = null;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function requiredEnvironment(name: string, fallback?: string): string {
  const value = process.env[name] || fallback;
  if (!value) throw new ApiError(500, `Server chưa cấu hình ${name}.`);
  return value;
}

function getSupabaseUrl(): string {
  return requiredEnvironment("SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL);
}

export function getSupabaseAdmin(): SupabaseClient {
  const secretKey = requiredEnvironment("SUPABASE_SECRET_KEY");
  adminClient ??= createClient(getSupabaseUrl(), secretKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  return adminClient;
}

function getSupabaseVerifier(): SupabaseClient {
  const publishableKey = requiredEnvironment(
    "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    process.env.SUPABASE_PUBLISHABLE_KEY,
  );
  verifierClient ??= createClient(getSupabaseUrl(), publishableKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  return verifierClient;
}

export async function authenticateRequest(request: Request): Promise<{ readonly id: string }> {
  const authorization = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(authorization);
  if (!match) throw new ApiError(401, "Thiếu phiên đăng nhập phòng.");
  const { data, error } = await getSupabaseVerifier().auth.getClaims(match[1]);
  const claims = data?.claims;
  const authenticatedAudience = claims?.aud === "authenticated" ||
    (Array.isArray(claims?.aud) && claims.aud.includes("authenticated"));
  if (
    error ||
    !claims ||
    typeof claims.sub !== "string" ||
    !claims.sub ||
    claims.role !== "authenticated" ||
    !authenticatedAudience
  ) {
    throw new ApiError(401, "Phiên đăng nhập phòng không hợp lệ.");
  }
  return { id: claims.sub };
}

export function inviteHash(token: string): string {
  if (!isValidRoomToken(token)) throw new ApiError(400, "Mã phòng không hợp lệ.");
  const pepper = requiredEnvironment("ROOM_INVITE_PEPPER");
  return createHmac("sha256", pepper).update(token).digest("hex");
}

export function campaignDeviceHash(deviceId: string): string {
  if (!/^[A-Za-z0-9_-]{32}$/.test(deviceId)) {
    throw new ApiError(400, "Mã thiết bị chiến dịch không hợp lệ.");
  }
  const pepper = requiredEnvironment("ROOM_INVITE_PEPPER");
  return createHmac("sha256", pepper)
    .update(`campaign-device:${deviceId}`)
    .digest("hex");
}

export interface DatabaseGame {
  readonly id: string;
  readonly state: GameState;
  readonly version: number;
  readonly status: "waiting" | "active" | "finished" | "expired";
  readonly red_user_id: string;
  readonly black_user_id: string | null;
  readonly last_action: "create" | "join" | "move" | "reset";
  readonly expires_at: string;
}

export async function findGameByToken(token: string): Promise<DatabaseGame> {
  const admin = getSupabaseAdmin();
  const { data: invite, error: inviteError } = await admin
    .from("xiangqi_room_invites")
    .select("game_id")
    .eq("invite_hash", inviteHash(token))
    .maybeSingle();
  if (inviteError) throw new ApiError(500, "Không thể đọc mã mời phòng.");
  if (!invite) throw new ApiError(404, "Phòng không tồn tại hoặc link đã sai.");

  const { data: game, error: gameError } = await admin
    .from("xiangqi_games")
    .select("id,state,version,status,red_user_id,black_user_id,last_action,expires_at")
    .eq("id", invite.game_id)
    .maybeSingle();
  if (gameError) throw new ApiError(500, "Không thể tải trạng thái phòng.");
  if (!game) throw new ApiError(404, "Phòng không còn tồn tại.");
  if (new Date(game.expires_at).getTime() <= Date.now()) {
    throw new ApiError(410, "Phòng đã hết hạn. Hãy tạo phòng mới.");
  }
  return game as DatabaseGame;
}

export async function getRoomSeat(gameId: string, userId: string): Promise<RoomSeat | null> {
  const { data, error } = await getSupabaseAdmin()
    .from("xiangqi_game_members")
    .select("seat")
    .eq("game_id", gameId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new ApiError(500, "Không thể xác định ghế trong phòng.");
  return (data?.seat as RoomSeat | undefined) ?? null;
}

interface RoomMemberNameRow {
  readonly seat: RoomSeat;
  readonly display_name: string | null;
}

function storedPlayerName(value: string | null | undefined, fallback: string): string {
  const name = value?.trim();
  return name || fallback;
}

/** Read only public player names; never expose the anonymous user ids. */
export async function getRoomPlayers(gameId: string): Promise<RoomPlayers> {
  const { data, error } = await getSupabaseAdmin()
    .from("xiangqi_game_members")
    .select("seat,display_name")
    .eq("game_id", gameId)
    .in("seat", ["red", "black"]);
  if (error) throw new ApiError(500, "Không thể đọc tên người chơi trong phòng.");

  const rows = (data ?? []) as RoomMemberNameRow[];
  const red = rows.find((member) => member.seat === "red");
  const black = rows.find((member) => member.seat === "black");
  return {
    red: storedPlayerName(red?.display_name, "Người chơi Đỏ"),
    black: black ? storedPlayerName(black.display_name, "Người chơi Đen") : null,
  };
}

export async function requireRoomMember(
  token: string,
  userId: string,
): Promise<{ game: DatabaseGame; seat: RoomSeat }> {
  const admin = getSupabaseAdmin();
  const { data: fastRoom, error: fastRoomError } = await admin
    .rpc("get_xiangqi_room_for_member", {
      target_invite_hash: inviteHash(token),
      target_user_id: userId,
    })
    .maybeSingle();

  if (!fastRoomError && fastRoom) {
    const row = fastRoom as DatabaseGame & { readonly seat: RoomSeat };
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      throw new ApiError(410, "Phòng đã hết hạn. Hãy tạo phòng mới.");
    }
    const { seat: fastSeat, ...game } = row;
    return { game, seat: fastSeat };
  }

  // Rollout compatibility: code can deploy before migration 003 reaches a
  // project. Unexpected RPC failures remain errors instead of being hidden.
  if (
    fastRoomError &&
    fastRoomError.code !== "PGRST202" &&
    fastRoomError.code !== "42883"
  ) {
    throw new ApiError(500, "Không thể xác minh thành viên phòng.");
  }

  const game = await findGameByToken(token);
  const seat = await getRoomSeat(game.id, userId);
  if (!seat) throw new ApiError(403, "Bạn chưa tham gia phòng này.");
  return { game, seat };
}

export async function roomSession(game: DatabaseGame, seat: RoomSeat) {
  return {
    gameId: game.id,
    seat,
    state: game.state,
    version: Number(game.version),
    hasOpponent: Boolean(game.black_user_id),
    players: await getRoomPlayers(game.id),
    lastAction: game.last_action,
  };
}

export function apiResponse(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

export function apiErrorResponse(error: unknown): Response {
  if (error instanceof ApiError) return apiResponse({ error: error.message }, error.status);
  console.error("Unexpected room API error", error);
  return apiResponse({ error: "Lỗi server phòng đấu." }, 500);
}

export async function requestBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const value = await request.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    return value as Record<string, unknown>;
  } catch {
    throw new ApiError(400, "Nội dung yêu cầu không hợp lệ.");
  }
}
