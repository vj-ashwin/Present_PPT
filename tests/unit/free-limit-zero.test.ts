import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ADD_API_KEY_CTA_LABEL,
  API_KEY_SETTINGS_HREF,
  FREE_LIMIT_ZERO_CODE,
  FREE_LIMIT_ZERO_MESSAGE,
  formatPublicFreeTierCopy,
  isFreeTierFullyDisabled,
  QUOTA_LABELS,
  type LimitCounters,
  type QuotaAction,
} from "@/config/limit-copy";
import {
  describeQuotaBanner,
  describeQuotaMeter,
  quotaActionButtonDescription,
  quotaActionButtonLabel,
  quotaActionGate,
  quotaActionState,
  type QuotaSnapshot,
} from "@/lib/limits/quota-display";

const hoisted = vi.hoisted(() => ({
  getAdminDb: vi.fn(),
  hasByokKey: vi.fn(async () => false),
  loadByokKeys: vi.fn(async () => ({})),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/firebase/admin", () => ({
  getAdminDb: hoisted.getAdminDb,
}));
vi.mock("@/lib/auth/byok", () => ({
  hasByokKey: hoisted.hasByokKey,
  loadByokKeys: hoisted.loadByokKeys,
}));
vi.mock("firebase-admin/firestore", () => ({
  FieldValue: {
    increment: (value: number) => ({ __increment: value }),
    serverTimestamp: () => "SERVER_TIMESTAMP",
  },
}));

type DocData = Record<string, unknown>;

interface FakeDocRef {
  path: string;
  id: string;
  collection: (name: string) => { doc: (id?: string) => FakeDocRef };
  get: () => Promise<{ exists: boolean; data: () => DocData | undefined }>;
}

function createFakeDb(existing: Record<string, DocData> = {}) {
  const writes: Array<{ path: string; data: DocData }> = [];

  const makeRef = (path: string): FakeDocRef => ({
    path,
    id: path.slice(path.lastIndexOf("/") + 1),
    collection: (name: string) => ({
      doc: (id?: string) => makeRef(`${path}/${name}/${id ?? "auto-id"}`),
    }),
    async get() {
      const data = existing[path];
      return { exists: data !== undefined, data: () => data };
    },
  });

  const runTransaction = vi.fn(
    async (
      callback: (transaction: {
        get: (ref: FakeDocRef) => Promise<{
          exists: boolean;
          data: () => DocData | undefined;
        }>;
        set: (ref: FakeDocRef, data: DocData) => void;
      }) => Promise<unknown>,
    ) => {
      const transaction = {
        get: (ref: FakeDocRef) => ref.get(),
        set: (ref: FakeDocRef, data: DocData) => {
          writes.push({ path: ref.path, data });
        },
      };
      return callback(transaction);
    },
  );

  return {
    db: {
      collection: (name: string) => ({
        doc: (id?: string) => makeRef(`${name}/${id ?? "auto-id"}`),
      }),
      runTransaction,
    },
    writes,
    runTransaction,
  };
}

const ENV_KEYS = [
  "DAILY_PPT_LIMIT",
  "DAILY_OUTLINE_LIMIT",
  "DAILY_SOURCE_LIMIT",
  "DAILY_SLIDE_REGENERATIONS",
  "DAILY_AI_CALLS_PER_USER",
  "GLOBAL_DAILY_AI_CALL_CAP",
] as const;

let savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  vi.clearAllMocks();
  hoisted.hasByokKey.mockResolvedValue(false);
  savedEnv = {};
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    // These tests exercise the zero-limit shutdown; the shipped defaults are
    // positive, so zero is set explicitly.
    if (key === "GLOBAL_DAILY_AI_CALL_CAP") delete process.env[key];
    else process.env[key] = "0";
  }
  vi.resetModules();
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = savedEnv[key];
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
});

const ACTIONS: QuotaAction[] = ["ppt", "outline", "source", "regen", "aiCall"];

const ZERO_LIMITS: LimitCounters = {
  pptCount: 0,
  outlineCount: 0,
  sourceCount: 0,
  regenCount: 0,
  aiCalls: 0,
};

const ZERO_QUOTA: QuotaSnapshot = {
  role: "Free Tier",
  remaining: ZERO_LIMITS,
  limits: ZERO_LIMITS,
};

const FREE_TOKEN = {
  uid: "user-1",
  email: "teacher@example.com",
  email_verified: true,
} as never;

const ADMIN_TOKEN = {
  uid: "admin-1",
  email: "ashwinvjkgi@gmail.com",
  email_verified: true,
} as never;

describe("free-tier daily limit configuration", () => {
  it("defaults to a 3-deck free allowance and keeps the global cap at 1000", async () => {
    for (const key of ENV_KEYS) delete process.env[key];
    vi.resetModules();
    const limits = await import("@/config/limits");

    expect(limits.DAILY_PPT_LIMIT).toBe(3);
    expect(limits.DAILY_OUTLINE_LIMIT).toBe(6);
    expect(limits.DAILY_SOURCE_LIMIT).toBe(10);
    expect(limits.DAILY_SLIDE_REGENERATIONS).toBe(10);
    expect(limits.DAILY_AI_CALLS_PER_USER).toBe(0);
    expect(limits.GLOBAL_DAILY_AI_CALL_CAP).toBe(1000);
  });

  it("never allows more than 5 free decks per day", async () => {
    process.env.DAILY_PPT_LIMIT = "50";
    vi.resetModules();
    const limits = await import("@/config/limits");
    expect(limits.DAILY_PPT_LIMIT).toBe(5);
  });

  it("reads positive env overrides and treats an explicit 0 as blocked", async () => {
    process.env.DAILY_PPT_LIMIT = " 2 ";
    process.env.DAILY_OUTLINE_LIMIT = "5";
    process.env.DAILY_SOURCE_LIMIT = "0";
    process.env.DAILY_SLIDE_REGENERATIONS = "4";
    process.env.DAILY_AI_CALLS_PER_USER = "10";
    process.env.GLOBAL_DAILY_AI_CALL_CAP = "250";
    vi.resetModules();

    const limits = await import("@/config/limits");

    expect(limits.getDailyLimitValues()).toEqual({
      pptCount: 2,
      outlineCount: 5,
      sourceCount: 0,
      regenCount: 4,
      aiCalls: 10,
    });
    expect(limits.GLOBAL_DAILY_AI_CALL_CAP).toBe(250);
  });

  it.each([
    "",
    "   ",
    "-1",
    "1.5",
    "abc",
    "1e3",
    "Infinity",
    "9007199254740992",
  ])("falls back to the default for an invalid free-limit env value (%j)", async (raw) => {
    for (const key of ENV_KEYS.slice(0, 5)) {
      process.env[key] = raw;
    }
    vi.resetModules();

    const limits = await import("@/config/limits");

    expect(limits.getDailyLimitValues()).toEqual({
      pptCount: 3,
      outlineCount: 6,
      sourceCount: 10,
      regenCount: 10,
      aiCalls: 0,
    });
  });
});

describe("zero-limit quota enforcement", () => {
  it("blocks free users for every action before opening a Firestore transaction", async () => {
    const fake = createFakeDb();
    hoisted.getAdminDb.mockReturnValue(fake.db);
    const { FreeLimitZeroError, reserveQuota } = await import(
      "@/lib/auth/quota"
    );

    for (const action of ACTIONS) {
      await expect(
        reserveQuota("user-1", FREE_TOKEN, action),
      ).rejects.toMatchObject({
        code: FREE_LIMIT_ZERO_CODE,
        action,
        message: FREE_LIMIT_ZERO_MESSAGE,
      });
    }

    await expect(
      reserveQuota("user-1", FREE_TOKEN, "outline"),
    ).rejects.toBeInstanceOf(FreeLimitZeroError);
    expect(fake.runTransaction).not.toHaveBeenCalled();
    expect(fake.writes).toEqual([]);
  });

  it("assertFreeActionEnabled blocks free users and allows admins/BYOK without touching Firestore", async () => {
    const fake = createFakeDb();
    hoisted.getAdminDb.mockReturnValue(fake.db);
    const { assertFreeActionEnabled } = await import("@/lib/auth/quota");

    await expect(
      assertFreeActionEnabled("user-1", FREE_TOKEN, "source"),
    ).rejects.toMatchObject({
      code: FREE_LIMIT_ZERO_CODE,
      action: "source",
      message: FREE_LIMIT_ZERO_MESSAGE,
    });
    await expect(
      assertFreeActionEnabled("admin-1", ADMIN_TOKEN, "source"),
    ).resolves.toBeUndefined();

    hoisted.hasByokKey.mockResolvedValue(true);
    await expect(
      assertFreeActionEnabled("user-1", FREE_TOKEN, "source"),
    ).resolves.toBeUndefined();
    expect(fake.runTransaction).not.toHaveBeenCalled();
  });

  it("leaves verified admins unlimited even when limits are 0", async () => {
    const fake = createFakeDb();
    hoisted.getAdminDb.mockReturnValue(fake.db);
    const { reserveQuota } = await import("@/lib/auth/quota");

    const result = await reserveQuota("admin-1", ADMIN_TOKEN, "outline");

    expect(result.status).toBe("bypassed");
    expect(fake.runTransaction).not.toHaveBeenCalled();
    expect(hoisted.hasByokKey).not.toHaveBeenCalled();
  });

  it("leaves users with their own API key unlimited even when limits are 0", async () => {
    hoisted.hasByokKey.mockResolvedValue(true);
    const fake = createFakeDb();
    hoisted.getAdminDb.mockReturnValue(fake.db);
    const { reserveQuota } = await import("@/lib/auth/quota");

    for (const action of ACTIONS) {
      const result = await reserveQuota("user-1", FREE_TOKEN, action);
      expect(result.status).toBe("bypassed");
    }

    expect(fake.runTransaction).not.toHaveBeenCalled();
  });

  it("allows a free reservation when an env override raises the limit", async () => {
    process.env.DAILY_OUTLINE_LIMIT = "2";
    vi.resetModules();
    const fake = createFakeDb();
    hoisted.getAdminDb.mockReturnValue(fake.db);
    const { reserveQuota } = await import("@/lib/auth/quota");

    const result = await reserveQuota(
      "user-1",
      FREE_TOKEN,
      "outline",
      new Date("2026-12-16T10:00:00.000Z"),
    );

    expect(result).toEqual({
      status: "reserved",
      usage: expect.objectContaining({ outlineCount: 1 }),
    });
    expect(fake.runTransaction).toHaveBeenCalledTimes(1);
  });

  it("reports configured zero limits in quota status for free and BYOK roles", async () => {
    const fake = createFakeDb();
    hoisted.getAdminDb.mockReturnValue(fake.db);
    const { getQuotaStatus } = await import("@/lib/auth/quota");

    const free = await getQuotaStatus("user-1", FREE_TOKEN);
    expect(free.role).toBe("Free Tier");
    expect(free.limits).toEqual(ZERO_LIMITS);
    expect(free.remaining).toEqual(ZERO_LIMITS);

    hoisted.hasByokKey.mockResolvedValue(true);
    const byok = await getQuotaStatus("user-1", FREE_TOKEN);
    expect(byok.role).toBe("BYOK");
    expect(byok.limits).toEqual(ZERO_LIMITS);
    expect(byok.remaining.pptCount).toBe(-1);
  });
});

describe("zero-safe quota display helpers", () => {
  it("blocks every action with the exact FREE_LIMIT_ZERO message and Settings CTA", () => {
    expect(FREE_LIMIT_ZERO_CODE).toBe("FREE_LIMIT_ZERO");
    expect(API_KEY_SETTINGS_HREF).toBe("/settings");

    for (const action of ACTIONS) {
      expect(quotaActionState(ZERO_QUOTA, action)).toEqual({
        kind: "zero",
        limit: 0,
        remaining: 0,
      });

      const gate = quotaActionGate(ZERO_QUOTA, action);
      expect(gate).toEqual({
        blocked: true,
        zero: true,
        message: FREE_LIMIT_ZERO_MESSAGE,
        ctaLabel: ADD_API_KEY_CTA_LABEL,
      });

      expect(quotaActionButtonLabel(ZERO_QUOTA, action, "Run")).toBe(
        "Run — unavailable",
      );
      expect(
        quotaActionButtonDescription(ZERO_QUOTA, action, "Normal description."),
      ).toBe(`Free daily ${QUOTA_LABELS[action]} limit is 0.`);
    }
  });

  it("describes the all-zero banner and meters without NaN or 0/0 claims", () => {
    const banner = describeQuotaBanner(ZERO_QUOTA);
    expect(banner).not.toBeNull();
    expect(banner).toMatchObject({
      unlimited: false,
      roleLabel: "Free tier",
      blocked: true,
      zero: true,
      allZero: true,
    });
    expect(banner?.items).toHaveLength(3);
    for (const item of banner?.items ?? []) {
      expect(item).toContain("unavailable (free daily limit 0)");
      expect(item).not.toContain("NaN");
      expect(item).not.toContain("0/0");
      expect(item).not.toContain("1 left");
    }
    expect(JSON.stringify(banner)).not.toMatch(/NaN|Infinity|undefined/);

    for (const action of ACTIONS) {
      const meter = describeQuotaMeter(ZERO_QUOTA, action);
      expect(meter.zero).toBe(true);
      expect(meter.primary).toBe("Unavailable");
      expect(meter.caption).toContain("API key");
      expect(JSON.stringify(meter)).not.toMatch(/NaN|Infinity|undefined/);
    }

    expect(formatPublicFreeTierCopy(ZERO_LIMITS)).toBe(FREE_LIMIT_ZERO_MESSAGE);
    expect(isFreeTierFullyDisabled(ZERO_LIMITS)).toBe(true);
  });

  it("shows mixed zero and available limits derived from the configured snapshot", () => {
    const limits: LimitCounters = {
      pptCount: 1,
      outlineCount: 0,
      sourceCount: 2,
      regenCount: 0,
      aiCalls: 0,
    };
    const quota: QuotaSnapshot = {
      role: "Free Tier",
      remaining: { ...limits },
      limits,
    };

    const banner = describeQuotaBanner(quota);
    expect(banner).toMatchObject({
      blocked: true,
      zero: true,
      allZero: false,
    });
    expect(banner?.items).toEqual([
      "PPT 1 left",
      "Outlines unavailable (free daily limit 0)",
      "Sources 2 left",
    ]);
    expect(JSON.stringify(banner)).not.toMatch(/NaN|Infinity|undefined/);

    expect(quotaActionGate(quota, "ppt").blocked).toBe(false);
    expect(quotaActionGate(quota, "outline").blocked).toBe(true);
    expect(quotaActionGate(quota, "source").blocked).toBe(false);
    expect(quotaActionGate(quota, "regen").blocked).toBe(true);
    expect(quotaActionGate(quota, "aiCall").blocked).toBe(true);

    const meter = describeQuotaMeter(quota, "ppt");
    expect(meter).toMatchObject({
      primary: "1",
      caption: "remaining today",
      zero: false,
      unlimited: false,
    });
    expect(describeQuotaMeter(quota, "outline").zero).toBe(true);

    expect(isFreeTierFullyDisabled(limits)).toBe(false);
    const publicCopy = formatPublicFreeTierCopy(limits);
    expect(publicCopy).toContain("1 PPT deck");
    expect(publicCopy).toContain("2 sources");
    expect(publicCopy).toContain(
      "Unavailable: outline, slide regeneration, AI call.",
    );
    expect(publicCopy).toContain(
      "Add your own Gemini or NVIDIA API key in Settings for unlimited generation.",
    );
  });

  it("treats admins and BYOK users as unlimited regardless of zero limits", () => {
    for (const role of ["Admin", "BYOK"] as const) {
      const quota: QuotaSnapshot = {
        role,
        remaining: {
          pptCount: -1,
          outlineCount: -1,
          sourceCount: -1,
          regenCount: -1,
          aiCalls: -1,
        },
        limits: ZERO_LIMITS,
      };

      for (const action of ACTIONS) {
        expect(quotaActionState(quota, action)).toEqual({ kind: "unlimited" });
        expect(quotaActionGate(quota, action).blocked).toBe(false);
        expect(describeQuotaMeter(quota, action)).toMatchObject({
          primary: "Unlimited",
          zero: false,
          unlimited: true,
        });
      }

      const banner = describeQuotaBanner(quota);
      expect(banner).toMatchObject({
        unlimited: true,
        blocked: false,
        zero: false,
        allZero: false,
      });
      expect(banner?.roleLabel).toBe(`${role} — unlimited`);
    }
  });

  it("renders an exhausted positive limit without NaN or division", () => {
    const quota: QuotaSnapshot = {
      role: "Free Tier",
      remaining: { ...ZERO_LIMITS },
      limits: { ...ZERO_LIMITS, outlineCount: 3 },
    };

    expect(quotaActionState(quota, "outline")).toEqual({
      kind: "exhausted",
      limit: 3,
      remaining: 0,
    });
    const gate = quotaActionGate(quota, "outline");
    expect(gate.blocked).toBe(true);
    expect(gate.zero).toBe(false);
    expect(gate.message).toContain("Daily outline limit reached.");
    expect(gate.message).toContain("midnight IST");
    expect(gate.ctaLabel).toBe(ADD_API_KEY_CTA_LABEL);
    expect(quotaActionButtonLabel(quota, "outline", "Generate")).toBe(
      "Generate — daily limit reached",
    );

    const meter = describeQuotaMeter(quota, "outline");
    expect(meter.primary).toBe("0");
    expect(meter.caption).toContain("resets midnight IST");
    expect(JSON.stringify(meter)).not.toMatch(/NaN|Infinity|undefined/);

    const banner = describeQuotaBanner(quota);
    expect(banner?.items).toContain("Outlines 0 left");
    expect(JSON.stringify(banner)).not.toMatch(/NaN|Infinity|undefined/);
  });

  it("handles missing or malformed quota data without NaN or division", () => {
    expect(quotaActionState(null, "outline")).toEqual({ kind: "unknown" });
    expect(quotaActionGate(undefined, "outline").blocked).toBe(false);
    expect(describeQuotaBanner(null)).toBeNull();
    expect(describeQuotaMeter(null, "ppt")).toMatchObject({
      primary: "—",
      zero: false,
      unlimited: false,
    });

    const malformed: QuotaSnapshot = {
      role: "Free Tier",
      remaining: {
        pptCount: Number.NaN,
        outlineCount: -5,
        sourceCount: 0,
        regenCount: 0,
        aiCalls: 0,
      },
    };
    const meter = describeQuotaMeter(malformed, "ppt");
    expect(meter.primary).toBe("0");
    expect(JSON.stringify(meter)).not.toMatch(/NaN|Infinity|undefined/);
    const banner = describeQuotaBanner(malformed);
    expect(JSON.stringify(banner)).not.toMatch(/NaN|Infinity|undefined/);
  });
});
