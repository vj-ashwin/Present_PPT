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

/**
 * Users on the site's shared keys get a small daily allowance: 3 decks by
 * default, never more than 5. Admins and users with their own key are
 * unlimited and are not governed by these numbers. An explicit 0 still turns
 * the action off for free users.
 */
export const DEFAULT_FREE_PPT_LIMIT = 3;
export const MAX_FREE_PPT_LIMIT = 5;

export function clampFreePptLimit(value: number): number {
  return Math.min(MAX_FREE_PPT_LIMIT, Math.max(0, value));
}

export const DAILY_PPT_LIMIT = clampFreePptLimit(
  nonNegativeIntEnv("DAILY_PPT_LIMIT", DEFAULT_FREE_PPT_LIMIT),
);
// Enough supporting actions to finish the allowed decks.
export const DAILY_OUTLINE_LIMIT = nonNegativeIntEnv("DAILY_OUTLINE_LIMIT", 6);
export const DAILY_SOURCE_LIMIT = nonNegativeIntEnv("DAILY_SOURCE_LIMIT", 10);
export const DAILY_SLIDE_REGENERATIONS = nonNegativeIntEnv(
  "DAILY_SLIDE_REGENERATIONS",
  10,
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
