import {
  ADD_API_KEY_CTA_LABEL,
  FREE_LIMIT_ZERO_MESSAGE,
  LIMIT_RESET_LABEL,
  QUOTA_ACTION_FIELD,
  QUOTA_BANNER_LABELS,
  QUOTA_LABELS,
  QUOTA_METER_LABELS,
  type LimitCounters,
  type QuotaAction,
  type QuotaCounterField,
} from "@/config/limit-copy";

export interface QuotaSnapshot {
  role: "Admin" | "BYOK" | "Free Tier";
  remaining: LimitCounters;
  limits?: LimitCounters;
}

export type QuotaActionState =
  | { kind: "unknown" }
  | { kind: "unlimited" }
  | { kind: "zero"; limit: 0; remaining: 0 }
  | { kind: "exhausted"; limit: number | null; remaining: 0 }
  | { kind: "available"; limit: number | null; remaining: number };

function nonNegativeInt(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.max(0, Math.floor(value));
}

function remainingFor(
  quota: QuotaSnapshot,
  field: QuotaCounterField,
): number {
  return nonNegativeInt(quota.remaining?.[field]) ?? 0;
}

export function quotaActionState(
  quota: QuotaSnapshot | null | undefined,
  action: QuotaAction,
): QuotaActionState {
  if (!quota) return { kind: "unknown" };
  if (quota.role === "Admin" || quota.role === "BYOK") {
    return { kind: "unlimited" };
  }

  const field = QUOTA_ACTION_FIELD[action];
  const remaining = remainingFor(quota, field);
  const rawLimit = quota.limits?.[field];
  const limit =
    typeof rawLimit === "number" && Number.isFinite(rawLimit)
      ? nonNegativeInt(rawLimit)
      : null;

  if (limit === 0) {
    return { kind: "zero", limit: 0, remaining: 0 };
  }
  if (remaining <= 0) {
    return { kind: "exhausted", limit, remaining: 0 };
  }
  return { kind: "available", limit, remaining };
}

export interface QuotaActionGate {
  blocked: boolean;
  zero: boolean;
  message: string | null;
  ctaLabel: string | null;
}

export function quotaActionGate(
  quota: QuotaSnapshot | null | undefined,
  action: QuotaAction,
): QuotaActionGate {
  const state = quotaActionState(quota, action);
  if (state.kind === "zero") {
    return {
      blocked: true,
      zero: true,
      message: FREE_LIMIT_ZERO_MESSAGE,
      ctaLabel: ADD_API_KEY_CTA_LABEL,
    };
  }
  if (state.kind === "exhausted") {
    return {
      blocked: true,
      zero: false,
      message: `Daily ${QUOTA_LABELS[action]} limit reached. Resets at ${LIMIT_RESET_LABEL}. Add your own Gemini or NVIDIA API key in Settings for unlimited generation.`,
      ctaLabel: ADD_API_KEY_CTA_LABEL,
    };
  }
  return { blocked: false, zero: false, message: null, ctaLabel: null };
}

export function quotaActionButtonLabel(
  quota: QuotaSnapshot | null | undefined,
  action: QuotaAction,
  idleLabel: string,
): string {
  const state = quotaActionState(quota, action);
  if (state.kind === "zero") return `${idleLabel} — unavailable`;
  if (state.kind === "exhausted") return `${idleLabel} — daily limit reached`;
  return idleLabel;
}

export function quotaActionButtonDescription(
  quota: QuotaSnapshot | null | undefined,
  action: QuotaAction,
  idleDescription: string,
): string {
  const state = quotaActionState(quota, action);
  if (state.kind === "zero") {
    return `Free daily ${QUOTA_LABELS[action]} limit is 0.`;
  }
  if (state.kind === "exhausted") {
    return `Daily ${QUOTA_LABELS[action]} limit reached. Resets at ${LIMIT_RESET_LABEL}.`;
  }
  return idleDescription;
}

export interface QuotaBannerDisplay {
  unlimited: boolean;
  roleLabel: string;
  items: string[];
  blocked: boolean;
  zero: boolean;
  allZero: boolean;
  /** At least one action is down to its last use. */
  low: boolean;
}

export function describeQuotaBanner(
  quota: QuotaSnapshot | null | undefined,
): QuotaBannerDisplay | null {
  if (!quota) return null;

  if (quota.role === "Admin" || quota.role === "BYOK") {
    return {
      unlimited: true,
      roleLabel: `${quota.role} — unlimited`,
      items: [],
      blocked: false,
      zero: false,
      allZero: false,
      low: false,
    };
  }

  const bannerActions: QuotaAction[] = ["ppt", "outline", "source"];
  let zero = false;
  let blocked = false;
  let zeroCount = 0;
  let low = false;

  const items = bannerActions.map((action) => {
    const state = quotaActionState(quota, action);
    const label = QUOTA_BANNER_LABELS[action];
    if (state.kind === "zero") {
      zero = true;
      blocked = true;
      zeroCount += 1;
      return `${label} unavailable (free daily limit 0)`;
    }
    if (state.kind === "exhausted") {
      blocked = true;
      return `${label} 0 left`;
    }
    if (state.kind === "available") {
      if (state.remaining <= 1) low = true;
      return `${label} ${state.remaining} left`;
    }
    return `${label} unavailable`;
  });

  return {
    unlimited: false,
    roleLabel: "Free tier",
    items,
    blocked,
    zero,
    allZero: zeroCount === bannerActions.length,
    low,
  };
}

export interface QuotaMeterDisplay {
  label: string;
  primary: string;
  caption: string | null;
  zero: boolean;
  unlimited: boolean;
}

export function describeQuotaMeter(
  quota: QuotaSnapshot | null | undefined,
  action: QuotaAction,
): QuotaMeterDisplay {
  const field = QUOTA_ACTION_FIELD[action];
  const label = QUOTA_METER_LABELS[field];
  const state = quotaActionState(quota, action);

  if (state.kind === "unlimited") {
    return {
      label,
      primary: "Unlimited",
      caption: null,
      zero: false,
      unlimited: true,
    };
  }
  if (state.kind === "zero") {
    return {
      label,
      primary: "Unavailable",
      caption: "Free daily limit is 0 · add your own API key",
      zero: true,
      unlimited: false,
    };
  }
  if (state.kind === "exhausted") {
    return {
      label,
      primary: "0",
      caption: `remaining today · resets ${LIMIT_RESET_LABEL}`,
      zero: false,
      unlimited: false,
    };
  }
  if (state.kind === "available") {
    return {
      label,
      primary: String(state.remaining),
      caption: "remaining today",
      zero: false,
      unlimited: false,
    };
  }
  return {
    label,
    primary: "—",
    caption: "loading current limits",
    zero: false,
    unlimited: false,
  };
}
