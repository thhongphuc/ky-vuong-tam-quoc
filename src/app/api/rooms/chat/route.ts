import {
  ApiError,
  apiErrorResponse,
  apiResponse,
  authenticateRequest,
  getSupabaseAdmin,
  requestBody,
  requireRoomMember,
} from "@/lib/supabase/server";
import { parseRoomChatText } from "@/lib/rooms/protocol";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  try {
    const user = await authenticateRequest(request);
    const body = await requestBody(request);
    if (typeof body.token !== "string") throw new ApiError(400, "Thiếu mã phòng.");
    const text = parseRoomChatText(body.text);
    if (!text) throw new ApiError(400, "Tin nhắn không hợp lệ.");

    const { game } = await requireRoomMember(body.token, user.id);
    const admin = getSupabaseAdmin();
    const oneSecondAgo = new Date(Date.now() - 1_000).toISOString();
    const { data: recent, error: recentError } = await admin
      .from("xiangqi_room_messages")
      .select("id")
      .eq("game_id", game.id)
      .eq("sender_id", user.id)
      .gte("created_at", oneSecondAgo)
      .limit(1);
    if (recentError) throw new ApiError(500, "Không thể kiểm tra giới hạn chat.");
    if (recent && recent.length > 0) throw new ApiError(429, "Gửi tin nhắn chậm lại một chút nhé.");

    const { data, error } = await admin
      .from("xiangqi_room_messages")
      .insert({ game_id: game.id, sender_id: user.id, text })
      .select("id,game_id,sender_id,text,created_at")
      .single();
    if (error) throw new ApiError(500, "Không thể gửi tin nhắn.");
    return apiResponse(data, 201);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
