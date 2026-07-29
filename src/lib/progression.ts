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

export function loadProgress(): CampaignProgress {
  if (typeof window === "undefined") return DEFAULT_PROGRESS;
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null") as
      | Partial<CampaignProgress>
      | null;
    if (!parsed) return DEFAULT_PROGRESS;
    const unlockedLevel = Math.min(5, Math.max(1, Number(parsed.unlockedLevel) || 1)) as AILevel;
    const clearedLevels = Array.isArray(parsed.clearedLevels)
      ? parsed.clearedLevels.filter(
          (level): level is AILevel => Number.isInteger(level) && level >= 1 && level <= 5,
        )
      : [];
    return {
      unlockedLevel,
      score: Math.max(0, Number(parsed.score) || 0),
      clearedLevels: [...new Set(clearedLevels)],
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
  if (typeof window !== "undefined") {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  }
  return next;
}

export function resetProgress(): CampaignProgress {
  if (typeof window !== "undefined") window.localStorage.removeItem(STORAGE_KEY);
  return DEFAULT_PROGRESS;
}
