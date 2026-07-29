import { applyMove, getGameStatus } from "@/lib/xiangqi";
import { parseExpectedPly, parseMove } from "@/lib/rooms/protocol";
import {
  ApiError,
  apiErrorResponse,
  apiResponse,
  authenticateRequest,
  getSupabaseAdmin,
  requestBody,
  requireRoomMember,
  roomSession,
  type DatabaseGame,
} from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  try {
    const user = await authenticateRequest(request);
    const body = await requestBody(request);
    if (typeof body.token !== "string") throw new ApiError(400, "Thiếu mã phòng.");
    const move = parseMove(body.move);
    const expectedPly = parseExpectedPly(body.expectedPly);
    if (!move || expectedPly === null) throw new ApiError(400, "Nước đi không hợp lệ.");

    const { game, seat } = await requireRoomMember(body.token, user.id);
    if (game.status === "finished") throw new ApiError(409, "Ván cờ đã kết thúc.");
    if (!game.black_user_id) throw new ApiError(409, "Hãy chờ đối thủ vào phòng.");
    if (seat === "spectator" || seat !== game.state.turn) {
      throw new ApiError(403, "Chưa đến lượt của bạn.");
    }
    if (game.state.ply !== expectedPly) {
      throw new ApiError(409, "Bàn cờ đã thay đổi; đang tải lại trạng thái mới.");
    }

    let nextState;
    try {
      nextState = applyMove(game.state, move);
    } catch {
      throw new ApiError(422, "Server từ chối nước cờ không hợp lệ.");
    }
    const status = getGameStatus(nextState);
    const nextVersion = Number(game.version) + 1;
    const { data, error } = await getSupabaseAdmin()
      .from("xiangqi_games")
      .update({
        state: nextState,
        version: nextVersion,
        status: status.winner ? "finished" : "active",
        winner: status.winner,
        result_reason: status.winner ? status.phase : null,
        last_action: "move",
        updated_at: new Date().toISOString(),
      })
      .eq("id", game.id)
      .eq("version", game.version)
      .select("id,state,version,status,red_user_id,black_user_id,last_action,expires_at")
      .maybeSingle();
    if (error) throw new ApiError(500, "Không thể lưu nước đi.");
    if (!data) throw new ApiError(409, "Có nước đi khác vừa được lưu; đang đồng bộ lại.");

    return apiResponse(await roomSession(data as DatabaseGame, seat));
  } catch (error) {
    return apiErrorResponse(error);
  }
}
