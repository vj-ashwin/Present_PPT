import {
  FREE_TIER_LIMIT_DEFAULT,
  LIMIT_RESET_ZONE,
  QUOTA_LABELS,
  type LimitCounters,
} from "./limit-copy";

/**
 * Reads a non-negative safe integer from env. Empty, negative, decimal, and
 * malformed values fall back to `fallback`; an explicit "0" is valid and means
 * the action is unavailable to free-tier users.
 */
export function nonNegativeIntEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (typeof raw !== "string") return fallback;

  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return fallback;

  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

export const DAILY_PPT_LIMIT = nonNegativeIntEnv(
  "DAILY_PPT_LIMIT",
  FREE_TIER_LIMIT_DEFAULT,
);
export const DAILY_OUTLINE_LIMIT = nonNegativeIntEnv(
  "DAILY_OUTLINE_LIMIT",
  FREE_TIER_LIMIT_DEFAULT,
);
export const DAILY_SOURCE_LIMIT = nonNegativeIntEnv(
  "DAILY_SOURCE_LIMIT",
  FREE_TIER_LIMIT_DEFAULT,
);
export const DAILY_SLIDE_REGENERATIONS = nonNegativeIntEnv(
  "DAILY_SLIDE_REGENERATIONS",
  FREE_TIER_LIMIT_DEFAULT,
);
export const DAILY_AI_CALLS_PER_USER = nonNegativeIntEnv(
  "DAILY_AI_CALLS_PER_USER",
  FREE_TIER_LIMIT_DEFAULT,
);
export const GLOBAL_DAILY_AI_CALL_CAP = nonNegativeIntEnv(
  "GLOBAL_DAILY_AI_CALL_CAP",
  1000,
);

export { LIMIT_RESET_ZONE, QUOTA_LABELS };

export function getDailyLimitValues(): LimitCounters {
  return {
    pptCount: DAILY_PPT_LIMIT,
    outlineCount: DAILY_OUTLINE_LIMIT,
    sourceCount: DAILY_SOURCE_LIMIT,
    regenCount: DAILY_SLIDE_REGENERATIONS,
    aiCalls: DAILY_AI_CALLS_PER_USER,
  };
}
