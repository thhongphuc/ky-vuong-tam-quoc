import { randomBytes, randomUUID } from "node:crypto";
import { createInitialState } from "@/lib/xiangqi";
import { parsePlayerName } from "@/lib/rooms/protocol";
import {
  ApiError,
  apiErrorResponse,
  apiResponse,
  authenticateRequest,
  getSupabaseAdmin,
  inviteHash,
  requestBody,
  roomSession,
  type DatabaseGame,
} from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  let gameId: string | null = null;
  try {
    const user = await authenticateRequest(request);
    const body = await requestBody(request);
    const displayName = parsePlayerName(body.name);
    if (!displayName) throw new ApiError(400, "Tên người chơi không hợp lệ.");
    const admin = getSupabaseAdmin();
    const token = randomBytes(24).toString("base64url");
    gameId = randomUUID();
    const state = createInitialState();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1_000).toISOString();

    const { error: gameError } = await admin.from("xiangqi_games").insert({
      id: gameId,
      state,
      version: 0,
      status: "waiting",
      red_user_id: user.id,
      black_user_id: null,
      winner: null,
      result_reason: null,
      last_action: "create",
      expires_at: expiresAt,
    });
    if (gameError) throw new ApiError(500, "Không thể tạo bàn cờ trong database.");

    const { error: inviteError } = await admin.from("xiangqi_room_invites").insert({
      game_id: gameId,
      invite_hash: inviteHash(token),
    });
    if (inviteError) throw new ApiError(500, "Không thể tạo link mời an toàn.");

    const { error: memberError } = await admin.from("xiangqi_game_members").insert({
      game_id: gameId,
      user_id: user.id,
      seat: "red",
      display_name: displayName,
    });
    if (memberError) throw new ApiError(500, "Không thể nhận ghế Đỏ.");

    const game: DatabaseGame = {
      id: gameId,
      state,
      version: 0,
      status: "waiting",
      red_user_id: user.id,
      black_user_id: null,
      last_action: "create",
      expires_at: expiresAt,
    };
    return apiResponse({ token, ...(await roomSession(game, "red")) }, 201);
  } catch (error) {
    if (gameId) {
      await getSupabaseAdmin().from("xiangqi_games").delete().eq("id", gameId);
    }
    return apiErrorResponse(error);
  }
}
