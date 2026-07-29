"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const supabasePublishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";

let browserClient: SupabaseClient | null = null;

/**
 * Keep the anonymous room identity in the current browser tab only.
 *
 * Supabase defaults to localStorage. That makes a second tab reuse the
 * creator's anonymous JWT, so `/api/rooms/join` sees the existing red seat
 * instead of assigning the guest to black. sessionStorage gives each tab its
 * own auth session while still surviving client-side navigation and reloads
 * in that tab.
 */
function getRoomSessionStorage(): Storage | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    return window.sessionStorage;
  } catch {
    // Storage can be unavailable in privacy-restricted contexts. Supabase
    // will fall back to an in-memory session when persistence is disabled.
    return undefined;
  }
}

export function isSupabaseRoomConfigured(): boolean {
  return Boolean(supabaseUrl && supabasePublishableKey);
}

export function getBrowserSupabase(): SupabaseClient {
  if (!isSupabaseRoomConfigured()) {
    throw new Error("Thiếu NEXT_PUBLIC_SUPABASE_URL hoặc NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.");
  }
  const storage = getRoomSessionStorage();
  browserClient ??= createClient(supabaseUrl, supabasePublishableKey, {
    auth: {
      autoRefreshToken: true,
      // If browser storage is blocked, keep the session in Supabase's
      // in-memory adapter instead of silently falling back to shared
      // localStorage.
      persistSession: Boolean(storage),
      storage,
      storageKey: "ky-vuong-supabase-auth",
      detectSessionInUrl: true,
    },
  });
  return browserClient;
}

export async function getRoomAuth(): Promise<{ accessToken: string; userId: string }> {
  const supabase = getBrowserSupabase();
  const current = await supabase.auth.getSession();
  let data = current.data;
  if (current.error) throw current.error;

  if (!data.session) {
    const anonymous = await supabase.auth.signInAnonymously();
    if (anonymous.error || !anonymous.data.session) {
      throw anonymous.error ?? new Error("Không thể đăng nhập ẩn danh vào Supabase.");
    }
    data = { session: anonymous.data.session };
  }

  return {
    accessToken: data.session.access_token,
    userId: data.session.user.id,
  };
}

async function parseResponse<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok) {
    throw new Error(body?.error ?? `Yêu cầu phòng thất bại (${response.status}).`);
  }
  if (!body) throw new Error("Server trả về phản hồi phòng không hợp lệ.");
  return body;
}

export async function roomApi<T>(path: string, body: Record<string, unknown> = {}): Promise<T> {
  let auth = await getRoomAuth();
  const request = () =>
    fetch(path, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${auth.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      cache: "no-store",
    });

  let response = await request();
  if (response.status === 401) {
    const refreshed = await getBrowserSupabase().auth.refreshSession();
    if (refreshed.error || !refreshed.data.session) {
      throw refreshed.error ?? new Error("Phiên đăng nhập Supabase đã hết hạn.");
    }
    auth = {
      accessToken: refreshed.data.session.access_token,
      userId: refreshed.data.session.user.id,
    };
    response = await request();
  }
  return parseResponse<T>(response);
}
