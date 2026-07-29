import type { RoomSeat } from "@/lib/rooms/types";
import { parsePlayerName } from "@/lib/rooms/protocol";
import {
  ApiError,
  apiErrorResponse,
  apiResponse,
  authenticateRequest,
  findGameByToken,
  getRoomSeat,
  getSupabaseAdmin,
  requestBody,
  roomSession,
} from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  try {
    const user = await authenticateRequest(request);
    const body = await requestBody(request);
    const displayName = parsePlayerName(body.name);
    if (!displayName) throw new ApiError(400, "Tên người chơi không hợp lệ.");
    if (typeof body.token !== "string") throw new ApiError(400, "Thiếu mã phòng.");

    let game = await findGameByToken(body.token);
    let seat = await getRoomSeat(game.id, user.id);
    const admin = getSupabaseAdmin();

    if (!seat) {
      let desiredSeat: RoomSeat = game.black_user_id ? "spectator" : "black";
      let membership = await admin.from("xiangqi_game_members").insert({
        game_id: game.id,
        user_id: user.id,
        seat: desiredSeat,
        display_name: displayName,
      });

      if (membership.error?.code === "23505") {
        seat = await getRoomSeat(game.id, user.id);
        if (!seat && desiredSeat === "black") {
          desiredSeat = "spectator";
          membership = await admin.from("xiangqi_game_members").insert({
            game_id: game.id,
            user_id: user.id,
            seat: desiredSeat,
            display_name: displayName,
          });
          if (membership.error?.code === "23505") {
            seat = await getRoomSeat(game.id, user.id);
          }
        }
      }
      if (membership.error && !seat) {
        throw new ApiError(409, "Không thể nhận ghế trong phòng. Hãy tải lại trang.");
      }

      seat ??= desiredSeat;
      if (seat === "black") {
        const { error: updateError } = await admin
          .from("xiangqi_games")
          .update({
            black_user_id: user.id,
            status: game.status === "finished" ? "finished" : "active",
            last_action: "join",
            updated_at: new Date().toISOString(),
          })
          .eq("id", game.id)
          .is("black_user_id", null);
        if (updateError) throw new ApiError(500, "Không thể kích hoạt phòng.");
      }
      game = await findGameByToken(body.token);
    }

    const { error: nameError } = await admin
      .from("xiangqi_game_members")
      .update({ display_name: displayName })
      .eq("game_id", game.id)
      .eq("user_id", user.id)
      .neq("display_name", displayName);
    if (nameError) throw new ApiError(500, "Không thể lưu tên người chơi.");

    return apiResponse(await roomSession(game, seat));
  } catch (error) {
    return apiErrorResponse(error);
  }
}
