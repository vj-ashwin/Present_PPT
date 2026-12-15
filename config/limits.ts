function positiveEnv(name: string, fallback: number): number {
  const parsed = Number(process.env[name]);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

export const DAILY_PPT_LIMIT = positiveEnv("DAILY_PPT_LIMIT", 1);
export const DAILY_OUTLINE_LIMIT = positiveEnv("DAILY_OUTLINE_LIMIT", 3);
export const DAILY_SOURCE_LIMIT = positiveEnv("DAILY_SOURCE_LIMIT", 3);
export const DAILY_SLIDE_REGENERATIONS = positiveEnv(
  "DAILY_SLIDE_REGENERATIONS",
  15,
);
export const DAILY_AI_CALLS_PER_USER = positiveEnv(
  "DAILY_AI_CALLS_PER_USER",
  20,
);
export const GLOBAL_DAILY_AI_CALL_CAP = positiveEnv(
  "GLOBAL_DAILY_AI_CALL_CAP",
  1000,
);

export const LIMIT_RESET_ZONE = "Asia/Kolkata";

export const QUOTA_LABELS = {
  ppt: "PPT deck",
  outline: "outline",
  source: "source",
  regen: "slide regeneration",
  aiCall: "AI call",
} as const;
