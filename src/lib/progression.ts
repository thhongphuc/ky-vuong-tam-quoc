import type { AILevel } from "./xiangqi";

const STORAGE_KEY = "ky-vuong-campaign-v1";

export interface CampaignProgress {
  readonly unlockedLevel: AILevel;
  readonly score: number;
  readonly clearedLevels: readonly AILevel[];
}

export const DEFAULT_PROGRESS: CampaignProgress = {
  unlockedLevel: 1,
  score: 0,
  clearedLevels: [],
};

export function normalizeClearedLevels(value: unknown): AILevel[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(
    (level): level is AILevel => Number.isInteger(level) && level >= 1 && level <= 5,
  ))].sort((left, right) => left - right);
}

export function progressFromClearedLevels(value: unknown): CampaignProgress {
  const clearedLevels = normalizeClearedLevels(value);
  const highest = clearedLevels.at(-1) ?? 0;
  return {
    unlockedLevel: Math.min(5, Math.max(1, highest + 1)) as AILevel,
    score: clearedLevels.reduce((total, level) => total + level, 0),
    clearedLevels,
  };
}

export function mergeProgress(
  left: CampaignProgress,
  right: CampaignProgress,
): CampaignProgress {
  const fromLevels = progressFromClearedLevels([
    ...left.clearedLevels,
    ...right.clearedLevels,
  ]);
  return {
    unlockedLevel: Math.max(
      left.unlockedLevel,
      right.unlockedLevel,
      fromLevels.unlockedLevel,
    ) as AILevel,
    score: Math.max(left.score, right.score, fromLevels.score),
    clearedLevels: fromLevels.clearedLevels,
  };
}

function storeProgress(progress: CampaignProgress): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
}

export function loadProgress(): CampaignProgress {
  if (typeof window === "undefined") return DEFAULT_PROGRESS;
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null") as
      | Partial<CampaignProgress>
      | null;
    if (!parsed) return DEFAULT_PROGRESS;
    const unlockedLevel = Math.min(5, Math.max(1, Number(parsed.unlockedLevel) || 1)) as AILevel;
    const clearedLevels = normalizeClearedLevels(parsed.clearedLevels);
    return {
      unlockedLevel,
      score: Math.max(0, Number(parsed.score) || 0),
      clearedLevels,
    };
  } catch {
    return DEFAULT_PROGRESS;
  }
}

export function recordVictory(
  progress: CampaignProgress,
  level: AILevel,
): CampaignProgress {
  if (progress.clearedLevels.includes(level)) return progress;
  const next: CampaignProgress = {
    unlockedLevel: Math.min(5, Math.max(progress.unlockedLevel, level + 1)) as AILevel,
    score: progress.score + level,
    clearedLevels: [...progress.clearedLevels, level],
  };
  storeProgress(next);
  return next;
}

/**
 * Merge local campaign progress into the server record for this browser.
 * The server identifies the browser with an opaque HttpOnly cookie; no IP or
 * hardware address is collected. Failure is intentionally non-fatal so the
 * original localStorage mode remains available offline and in local builds.
 */
export async function syncCampaignProgress(
  localProgress: CampaignProgress,
): Promise<CampaignProgress> {
  if (typeof window === "undefined") return localProgress;
  try {
    const response = await fetch("/api/progress", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clearedLevels: localProgress.clearedLevels }),
      cache: "no-store",
      credentials: "same-origin",
    });
    if (!response.ok) return localProgress;
    const remote = await response.json() as Partial<CampaignProgress>;
    const merged = mergeProgress(localProgress, {
      unlockedLevel: Math.min(5, Math.max(1, Number(remote.unlockedLevel) || 1)) as AILevel,
      score: Math.max(0, Number(remote.score) || 0),
      clearedLevels: normalizeClearedLevels(remote.clearedLevels),
    });
    storeProgress(merged);
    return merged;
  } catch {
    return localProgress;
  }
}

export function resetProgress(): CampaignProgress {
  if (typeof window !== "undefined") window.localStorage.removeItem(STORAGE_KEY);
  return DEFAULT_PROGRESS;
}
