import { createInitialState } from "@/lib/xiangqi";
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
    const { game, seat } = await requireRoomMember(body.token, user.id);
    if (seat !== "red") throw new ApiError(403, "Chỉ chủ phòng phe Đỏ được tái đấu.");

    const { data, error } = await getSupabaseAdmin()
      .from("xiangqi_games")
      .update({
        state: createInitialState(),
        version: Number(game.version) + 1,
        status: game.black_user_id ? "active" : "waiting",
        winner: null,
        result_reason: null,
        last_action: "reset",
        updated_at: new Date().toISOString(),
      })
      .eq("id", game.id)
      .eq("version", game.version)
      .select("id,state,version,status,red_user_id,black_user_id,last_action,expires_at")
      .maybeSingle();
    if (error) throw new ApiError(500, "Không thể tạo ván mới.");
    if (!data) throw new ApiError(409, "Phòng vừa thay đổi; hãy thử lại.");

    return apiResponse(await roomSession(data as DatabaseGame, seat));
  } catch (error) {
    return apiErrorResponse(error);
  }
}
