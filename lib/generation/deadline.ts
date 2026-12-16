// Keep generation work inside the Vercel function limit with headroom for
// request parsing, quota writes, and response persistence. A killed function
// cannot run its refund path, so the deadline must stay comfortably below
// maxDuration.
export const GENERATION_DEADLINE_MARGIN_MS = 10_000;
export const DEFAULT_GENERATION_BUDGET_MS = 45_000;
export const MIN_GENERATION_ATTEMPT_BUDGET_MS = 1_000;

/**
 * User-visible waiting caps. These are deliberately shorter than the route
 * maxDuration so a busy provider fails over to the retry UI while there is
 * still time to refund the reserved credit.
 */
export const GENERATION_BUDGET_CAPS_MS = {
  outline: 75_000,
  slides: 240_000,
  intake: 45_000,
  visuals: 45_000,
} as const;

export type GenerationRoute = keyof typeof GENERATION_BUDGET_CAPS_MS;

export function createGenerationDeadline(
  maxDurationSeconds: number,
  route?: GenerationRoute,
  now = Date.now(),
): number {
  const routeBudgetMs = Math.max(
    5_000,
    (maxDurationSeconds * 1000) - Math.min(GENERATION_DEADLINE_MARGIN_MS, maxDurationSeconds * 250),
  );
  const capMs = route ? GENERATION_BUDGET_CAPS_MS[route] : routeBudgetMs;
  return now + Math.max(5_000, Math.min(routeBudgetMs, capMs));
}
