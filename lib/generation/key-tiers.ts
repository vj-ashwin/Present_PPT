import "server-only";

import { FieldValue } from "firebase-admin/firestore";
import { isAdminEmail } from "@/config/admins";
import { logActivity } from "@/lib/admin/logs";
import { getAdminAuth, getAdminDb } from "@/lib/firebase/admin";

export type KeyTier = "T1" | "T2" | "T3";
export type KeyProvider = "gemini" | "nvidia";

/**
 * Env names exactly as stored in .env.local and Vercel (case-sensitive).
 * T1 is the shared key, T2 the user-tier key, T3 the admin-only key.
 */
export const TIER_ENV: Record<KeyTier, Record<KeyProvider, string>> = {
  T1: { gemini: "GEMINI_API_KEY", nvidia: "NVIDIA_API_KEY" },
  T2: { gemini: "User_Gemini_Api_Key", nvidia: "NVIDIA_User_API_KEY" },
  T3: { gemini: "Admin_Gemini_Api_Key", nvidia: "NVIDIA_Admin_API_KEY" },
};

export const TIER_ORDER: KeyTier[] = ["T1", "T2", "T3"];

/** Only verified admins may spend T3. Normal users stop after T2. */
export function allowedTiers(isAdmin: boolean): KeyTier[] {
  return isAdmin ? ["T1", "T2", "T3"] : ["T1", "T2"];
}

function readEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  if (!value) return undefined;
  return value.replace(/^["']|["']$/g, "");
}

export type TierKeys = Partial<Record<KeyProvider, string>>;

const warned = new Set<string>();
function warnOnce(id: string, message: string): void {
  if (warned.has(id)) return;
  warned.add(id);
  console.warn(JSON.stringify({ event: "key_tier_config", message }));
}

/**
 * Keys for one tier. A key identical to one in an earlier tier is ignored, so
 * tiers can never silently share a quota.
 */
export function getTierKeys(tier: KeyTier): TierKeys {
  const keys: TierKeys = {};
  for (const provider of ["gemini", "nvidia"] as const) {
    const value = readEnv(TIER_ENV[tier][provider]);
    if (!value) continue;

    const earlier = TIER_ORDER.slice(0, TIER_ORDER.indexOf(tier));
    const duplicate = earlier.some(
      (other) => readEnv(TIER_ENV[other][provider]) === value,
    );
    if (duplicate) {
      warnOnce(
        `${tier}-${provider}-dup`,
        `${TIER_ENV[tier][provider]} equals an earlier tier's key and is ignored.`,
      );
      continue;
    }
    keys[provider] = value;
  }
  return keys;
}

export function hasAnyTierKey(tiers: KeyTier[]): boolean {
  return tiers.some((tier) => {
    const keys = getTierKeys(tier);
    return Boolean(keys.gemini || keys.nvidia);
  });
}

// --- Cooldowns -------------------------------------------------------------
// A tier/provider that returned a quota error is skipped until its cooldown
// ends. State lives in Firestore because serverless instances share no memory;
// each instance caches it briefly.

export type TierStatus = {
  until: number;
  reason: "exhausted" | "invalid-key";
  at: number;
};

const STATE_PATH = ["usage_global", "key_tiers"] as const;
const STATE_CACHE_MS = 30_000;
export const DEFAULT_EXHAUSTED_COOLDOWN_SECONDS = 60;
export const INVALID_KEY_COOLDOWN_SECONDS = 10 * 60;

let cache: { at: number; state: Record<string, TierStatus> } | null = null;
const localState: Record<string, TierStatus> = {};

function stateKey(tier: KeyTier, provider: KeyProvider): string {
  return `${tier}_${provider}`;
}

async function loadState(): Promise<Record<string, TierStatus>> {
  if (cache && Date.now() - cache.at < STATE_CACHE_MS) {
    return { ...cache.state, ...localState };
  }
  try {
    const snapshot = await getAdminDb().collection(STATE_PATH[0]).doc(STATE_PATH[1]).get();
    const data = (snapshot.data() ?? {}) as Record<string, unknown>;
    const state: Record<string, TierStatus> = {};
    for (const [key, value] of Object.entries(data)) {
      const entry = value as Partial<TierStatus> | null;
      if (entry && typeof entry.until === "number") {
        state[key] = {
          until: entry.until,
          reason: entry.reason === "invalid-key" ? "invalid-key" : "exhausted",
          at: typeof entry.at === "number" ? entry.at : 0,
        };
      }
    }
    cache = { at: Date.now(), state };
  } catch {
    // Without shared state each instance still honours its own cooldowns.
    cache = { at: Date.now(), state: {} };
  }
  return { ...cache.state, ...localState };
}

export async function cooldownSeconds(
  tier: KeyTier,
  provider: KeyProvider,
): Promise<number> {
  const state = await loadState();
  const entry = state[stateKey(tier, provider)];
  if (!entry) return 0;
  return Math.max(0, Math.ceil((entry.until - Date.now()) / 1000));
}

export async function markTierUnavailable(
  tier: KeyTier,
  provider: KeyProvider,
  reason: TierStatus["reason"],
  seconds?: number,
): Promise<void> {
  const wait =
    seconds && seconds > 0
      ? seconds
      : reason === "invalid-key"
        ? INVALID_KEY_COOLDOWN_SECONDS
        : DEFAULT_EXHAUSTED_COOLDOWN_SECONDS;
  const entry: TierStatus = { until: Date.now() + wait * 1000, reason, at: Date.now() };
  const key = stateKey(tier, provider);
  localState[key] = entry;
  console.warn(
    JSON.stringify({ event: "key_tier_unavailable", tier, provider, reason, seconds: wait }),
  );
  void logActivity({
    uid: null,
    event: "tier_unavailable",
    outcome: "failed",
    tier,
    provider,
    errorCode: reason === "invalid-key" ? "INVALID_KEY" : "QUOTA_EXHAUSTED",
  });
  try {
    await getAdminDb()
      .collection(STATE_PATH[0])
      .doc(STATE_PATH[1])
      .set({ [key]: entry, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  } catch {
    // Local state still applies for this instance.
  }
}

/** Admin override: lets a tier be tried again before its cooldown ends. */
export async function clearTierCooldown(
  tier: KeyTier,
  provider: KeyProvider,
): Promise<void> {
  const key = stateKey(tier, provider);
  delete localState[key];
  cache = null;
  await getAdminDb()
    .collection(STATE_PATH[0])
    .doc(STATE_PATH[1])
    .set({ [key]: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
}

export async function getTierStatuses(): Promise<
  Array<{
    tier: KeyTier;
    provider: KeyProvider;
    configured: boolean;
    cooldownSeconds: number;
    reason: TierStatus["reason"] | null;
  }>
> {
  const state = await loadState();
  return TIER_ORDER.flatMap((tier) =>
    (["gemini", "nvidia"] as const).map((provider) => {
      const entry = state[stateKey(tier, provider)];
      const remaining = entry
        ? Math.max(0, Math.ceil((entry.until - Date.now()) / 1000))
        : 0;
      return {
        tier,
        provider,
        configured: Boolean(getTierKeys(tier)[provider]),
        cooldownSeconds: remaining,
        reason: remaining > 0 && entry ? entry.reason : null,
      };
    }),
  );
}

/** Test hook. */
export function resetTierState(): void {
  cache = null;
  for (const key of Object.keys(localState)) delete localState[key];
}

// --- Role lookup -----------------------------------------------------------

const ADMIN_CACHE_MS = 5 * 60_000;
const adminCache = new Map<string, { at: number; value: boolean }>();

/**
 * Role from the verified account record, never from client input. Generation
 * code only receives a uid, so the email and verification flag are re-read.
 */
export async function isVerifiedAdminUid(uid: string): Promise<boolean> {
  const hit = adminCache.get(uid);
  if (hit && Date.now() - hit.at < ADMIN_CACHE_MS) return hit.value;

  let value = false;
  try {
    const user = await getAdminAuth().getUser(uid);
    value = user.emailVerified === true && isAdminEmail(user.email);
  } catch {
    value = false;
  }
  adminCache.set(uid, { at: Date.now(), value });
  return value;
}
