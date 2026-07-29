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
  type DatabaseGame,
} from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const GAME_SELECT = "id,state,version,status,red_user_id,black_user_id,last_action,expires_at";
const BLACK_SEAT_ACTIVATION_ATTEMPTS = 3;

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
    }

    // Recover an earlier request that inserted the Black membership but was
    // interrupted before activating the game. A version race (for example,
    // Red resetting while Black joins) returns zero rows without a PostgREST
    // error, so refresh the authoritative version and retry the CAS.
    if (seat === "black" && game.black_user_id !== user.id) {
      for (let attempt = 0; attempt < BLACK_SEAT_ACTIVATION_ATTEMPTS; attempt += 1) {
        const { data: activatedGame, error: updateError } = await admin
          .from("xiangqi_games")
          .update({
            black_user_id: user.id,
            // Keep the room version monotonic for every authoritative room
            // event, including the waiting → active transition. This lets
            // Broadcast and Postgres Changes deduplicate packets safely.
            version: Number(game.version) + 1,
            status: game.status === "finished" ? "finished" : "active",
            last_action: "join",
            updated_at: new Date().toISOString(),
          })
          .eq("id", game.id)
          .eq("version", game.version)
          .is("black_user_id", null)
          .select(GAME_SELECT)
          .maybeSingle();
        if (updateError) throw new ApiError(500, "Không thể kích hoạt phòng.");

        if (activatedGame) {
          game = activatedGame as DatabaseGame;
          break;
        }

        game = await findGameByToken(body.token);
        if (game.black_user_id === user.id || game.black_user_id !== null) break;
      }

      if (game.black_user_id !== user.id) {
        // Do not leave a unique Black membership behind when activation could
        // not be committed. A later visitor can then claim the seat normally.
        const { error: releaseError } = await admin
          .from("xiangqi_game_members")
          .delete()
          .eq("game_id", game.id)
          .eq("user_id", user.id)
          .eq("seat", "black");
        if (releaseError) throw new ApiError(500, "Không thể hoàn tác ghế Đen chưa kích hoạt.");
        throw new ApiError(409, "Phòng vừa thay đổi khi nhận ghế Đen. Hãy thử vào lại.");
      }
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
