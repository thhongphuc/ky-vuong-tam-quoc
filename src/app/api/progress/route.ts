import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { progressFromClearedLevels } from "@/lib/progression";
import {
  ApiError,
  apiErrorResponse,
  apiResponse,
  campaignDeviceHash,
  getSupabaseAdmin,
  requestBody,
} from "@/lib/supabase/server";

const DEVICE_COOKIE = "ky-vuong-campaign-device";
const DEVICE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function campaignDeviceId(): Promise<string> {
  const cookieStore = await cookies();
  const existing = cookieStore.get(DEVICE_COOKIE)?.value;
  if (existing && /^[A-Za-z0-9_-]{32}$/.test(existing)) return existing;

  const created = randomBytes(24).toString("base64url");
  cookieStore.set(DEVICE_COOKIE, created, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: DEVICE_MAX_AGE_SECONDS,
    priority: "high",
  });
  return created;
}

async function readClearedLevels(deviceHash: string): Promise<unknown> {
  const { data, error } = await getSupabaseAdmin()
    .from("xiangqi_campaign_progress")
    .select("cleared_levels")
    .eq("device_hash", deviceHash)
    .maybeSingle();
  if (error) throw new ApiError(500, "Không thể tải tiến độ chiến dịch.");
  return data?.cleared_levels ?? [];
}

export async function GET(): Promise<Response> {
  try {
    const deviceHash = campaignDeviceHash(await campaignDeviceId());
    return apiResponse(progressFromClearedLevels(await readClearedLevels(deviceHash)));
  } catch (error) {
    return apiErrorResponse(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const body = await requestBody(request);
    if (!Array.isArray(body.clearedLevels)) {
      throw new ApiError(400, "Tiến độ chiến dịch không hợp lệ.");
    }
    const requested = progressFromClearedLevels(body.clearedLevels);
    const deviceHash = campaignDeviceHash(await campaignDeviceId());
    const { data, error } = await getSupabaseAdmin().rpc(
      "merge_xiangqi_campaign_progress",
      {
        target_device_hash: deviceHash,
        target_cleared_levels: requested.clearedLevels,
      },
    );
    if (error) throw new ApiError(500, "Không thể lưu tiến độ chiến dịch.");
    return apiResponse(progressFromClearedLevels(data));
  } catch (error) {
    return apiErrorResponse(error);
  }
}
