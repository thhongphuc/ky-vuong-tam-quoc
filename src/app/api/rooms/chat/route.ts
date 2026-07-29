import {
  ApiError,
  apiErrorResponse,
  apiResponse,
  authenticateRequest,
  getSupabaseAdmin,
  requestBody,
  requireRoomMember,
} from "@/lib/supabase/server";

const ALLOWED_STICKERS = new Set(["😂", "🍜", "❤️", "😱"]);

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  try {
    const user = await authenticateRequest(request);
    const body = await requestBody(request);
    if (typeof body.token !== "string") throw new ApiError(400, "Thiếu mã phòng.");
    if (typeof body.text !== "string" || !ALLOWED_STICKERS.has(body.text)) {
      throw new ApiError(400, "Sticker không hợp lệ.");
    }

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
    if (recent && recent.length > 0) throw new ApiError(429, "Gửi sticker chậm lại một chút nhé.");

    const { data, error } = await admin
      .from("xiangqi_room_messages")
      .insert({ game_id: game.id, sender_id: user.id, text: body.text })
      .select("id,game_id,sender_id,text,created_at")
      .single();
    if (error) throw new ApiError(500, "Không thể gửi sticker.");
    return apiResponse(data, 201);
  } catch (error) {
    return apiErrorResponse(error);
  }
}
