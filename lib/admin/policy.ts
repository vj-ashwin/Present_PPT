/**
 * Pure admin-policy helpers: what a per-user record means for access and
 * limits. No server imports, so they are safe in tests and shared by routes.
 */
export type LimitAction = "ppt" | "outline" | "source" | "regen";

export interface AdminUserDoc {
  /** Set by the admin; temporary blocks also carry blockedUntilMs. */
  blocked?: boolean;
  blockReason?: string | null;
  blockedUntilMs?: number | null;
  /** Mirrors Firebase Auth `disabled`, kept for display. */
  suspended?: boolean;
  limits?: Partial<Record<LimitAction, number>>;
  extraToday?: ({ date: string } & Partial<Record<LimitAction, number>>) | null;
  ownKeyOnly?: boolean;
}

export const USER_BLOCKED_CODE = "USER_BLOCKED";
export const OWN_KEY_REQUIRED_CODE = "OWN_KEY_REQUIRED";
export const FREE_GENERATION_PAUSED_CODE = "FREE_GENERATION_PAUSED";

export type AccessCode =
  | typeof USER_BLOCKED_CODE
  | typeof OWN_KEY_REQUIRED_CODE
  | typeof FREE_GENERATION_PAUSED_CODE;

export interface AccessDecision {
  allowed: boolean;
  code?: AccessCode;
  reason?: string | null;
  until?: number | null;
}

export interface AccessContext {
  isAdmin: boolean;
  hasOwnKey: boolean;
  /** Global kill switch for users on the shared keys. */
  pauseFreeGeneration: boolean;
  /** The account email matches the admin denylist. */
  denied?: boolean;
}

/** Admins are never restricted, so an admin can not lock themselves out. */
export function evaluateAccess(
  doc: AdminUserDoc | null | undefined,
  context: AccessContext,
  nowMs: number,
): AccessDecision {
  if (context.isAdmin) return { allowed: true };

  if (context.denied) {
    return {
      allowed: false,
      code: USER_BLOCKED_CODE,
      reason: "this account is not permitted to use the service",
      until: null,
    };
  }

  if (doc?.suspended) {
    return { allowed: false, code: USER_BLOCKED_CODE, reason: "account suspended", until: null };
  }

  if (doc?.blocked) {
    const until = doc.blockedUntilMs ?? null;
    if (until === null || until > nowMs) {
      return {
        allowed: false,
        code: USER_BLOCKED_CODE,
        reason: doc.blockReason ?? null,
        until,
      };
    }
  }

  if (!context.hasOwnKey) {
    if (doc?.ownKeyOnly) {
      return { allowed: false, code: OWN_KEY_REQUIRED_CODE };
    }
    if (context.pauseFreeGeneration) {
      return { allowed: false, code: FREE_GENERATION_PAUSED_CODE };
    }
  }

  return { allowed: true };
}

/**
 * Daily limit for one action: the admin's per-user override (0 blocks the
 * action) or the global value, plus any credits granted for today only.
 */
export function effectiveLimit(
  globalLimit: number,
  action: LimitAction,
  doc: AdminUserDoc | null | undefined,
  dateKey: string,
): number {
  const override = doc?.limits?.[action];
  const base =
    typeof override === "number" && Number.isFinite(override) && override >= 0
      ? Math.floor(override)
      : globalLimit;
  const extra =
    doc?.extraToday?.date === dateKey ? (doc.extraToday[action] ?? 0) : 0;
  return base + (Number.isFinite(extra) && extra > 0 ? Math.floor(extra) : 0);
}

export const DEFAULT_LOG_RETENTION_DAYS = 30;
export const MAX_LOG_RETENTION_DAYS = 365;

export function clampRetentionDays(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_LOG_RETENTION_DAYS;
  return Math.min(MAX_LOG_RETENTION_DAYS, Math.floor(parsed));
}

export type ActivityEvent =
  | "action_started"
  | "action_failed"
  | "action_blocked"
  | "export"
  | "source_removed"
  | "tier_unavailable";

export type ActivityOutcome = "ok" | "failed" | "blocked";

/** Keeps logs free of content: only short, code-like strings survive. */
export function safeLogCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().slice(0, 60);
  return /^[A-Za-z0-9_.:-]+$/.test(trimmed) ? trimmed : null;
}

/**
 * Denylist entries are a full email ("a@b.com"), a domain ("b.com") or an
 * "@b.com" suffix. Matching is case-insensitive.
 */
export function isEmailDenied(
  email: string | null | undefined,
  denylist: readonly string[],
): boolean {
  const value = email?.trim().toLowerCase();
  if (!value || denylist.length === 0) return false;
  const domain = value.slice(value.lastIndexOf("@") + 1);
  return denylist.some((raw) => {
    const entry = raw.trim().toLowerCase().replace(/^@/, "");
    if (!entry) return false;
    return entry.includes("@") ? entry === value : entry === domain;
  });
}
