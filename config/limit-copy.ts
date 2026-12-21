// Client-safe limit labels, messages, and copy helpers. Keep this module free
// of process.env reads so server env overrides are only evaluated server-side.

export const LIMIT_RESET_ZONE = "Asia/Kolkata" as const;
export const LIMIT_RESET_LABEL = "midnight IST";

export const QUOTA_LABELS = {
  ppt: "PPT deck",
  outline: "outline",
  source: "source",
  regen: "slide regeneration",
  aiCall: "AI call",
} as const;

export const QUOTA_ACTIONS = [
  "ppt",
  "outline",
  "source",
  "regen",
  "aiCall",
] as const;

export type QuotaAction = (typeof QUOTA_ACTIONS)[number];

export interface LimitCounters {
  pptCount: number;
  outlineCount: number;
  sourceCount: number;
  regenCount: number;
  aiCalls: number;
}

export type QuotaCounterField = keyof LimitCounters;

export const QUOTA_ACTION_FIELD: Record<QuotaAction, QuotaCounterField> = {
  ppt: "pptCount",
  outline: "outlineCount",
  source: "sourceCount",
  regen: "regenCount",
  aiCall: "aiCalls",
};

export const QUOTA_BANNER_LABELS: Record<QuotaAction, string> = {
  ppt: "PPT",
  outline: "Outlines",
  source: "Sources",
  regen: "Slide regenerations",
  aiCall: "AI calls",
};

export const QUOTA_METER_LABELS: Record<QuotaCounterField, string> = {
  pptCount: "PPT decks",
  outlineCount: "Outlines",
  sourceCount: "Sources",
  regenCount: "Slide regenerations",
  aiCalls: "AI calls",
};

export const FREE_LIMIT_ZERO_CODE = "FREE_LIMIT_ZERO";
export const FREE_LIMIT_ZERO_MESSAGE =
  "Free generation is currently unavailable. Add your own Gemini or NVIDIA API key in Settings to use the app without limits.";
export const ADD_API_KEY_CTA_LABEL = "Add your own API key";
export const API_KEY_SETTINGS_HREF = "/settings";

export const FREE_TIER_LIMIT_DEFAULT = 0;

function counterValue(limits: Partial<LimitCounters> | null | undefined, field: QuotaCounterField): number {
  const value = limits?.[field];
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}

export function isFreeTierFullyDisabled(limits: Partial<LimitCounters>): boolean {
  return QUOTA_ACTIONS.every(
    (action) => counterValue(limits, QUOTA_ACTION_FIELD[action]) === 0,
  );
}

/**
 * Public landing/guide copy derived from the configured daily limits so it
 * never drifts from the server quota config.
 */
export function formatPublicFreeTierCopy(limits: Partial<LimitCounters>): string {
  if (isFreeTierFullyDisabled(limits)) {
    return FREE_LIMIT_ZERO_MESSAGE;
  }

  const active: string[] = [];
  const unavailable: string[] = [];

  for (const action of QUOTA_ACTIONS) {
    // AI calls are an internal safeguard, not a limit users plan around.
    if (action === "aiCall") continue;
    const field = QUOTA_ACTION_FIELD[action];
    const value = counterValue(limits, field);
    if (value === 0) {
      unavailable.push(QUOTA_LABELS[action]);
    } else {
      active.push(`${value} ${QUOTA_LABELS[action]}${value === 1 ? "" : "s"}`);
    }
  }

  const parts = [`Free daily limits: ${active.join(", ")}.`];
  if (unavailable.length > 0) {
    parts.push(`Unavailable: ${unavailable.join(", ")}.`);
  }
  parts.push(
    "Add your own Gemini or NVIDIA API key in Settings for unlimited generation.",
  );
  return parts.join(" ");
}
