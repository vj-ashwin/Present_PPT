import { beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  runTransaction: vi.fn(),
  batchSet: vi.fn(),
  hasByok: vi.fn(async () => false),
  adminDoc: { value: null as Record<string, unknown> | null },
  blocked: { value: false },
}));

vi.mock("@/lib/firebase/admin", () => ({
  getAdminAuth: vi.fn(),
  getAdminDb: () => ({
    runTransaction: hoisted.runTransaction,
    batch: () => ({ set: hoisted.batchSet, commit: async () => undefined }),
    collection: () => ({
      doc: () => ({ collection: () => ({ doc: () => ({}) }) }),
    }),
  }),
}));
vi.mock("firebase-admin/firestore", () => ({
  FieldValue: { increment: (n: number) => n, serverTimestamp: () => "TS" },
}));
vi.mock("@/lib/auth/byok", () => ({
  hasByokKey: hoisted.hasByok,
  loadByokKeys: vi.fn(async () => ({})),
}));
vi.mock("@/lib/admin/access", async () => {
  const actual = await vi.importActual<typeof import("@/lib/admin/access")>(
    "@/lib/admin/access",
  );
  return {
    ...actual,
    getAdminUserDoc: async () => hoisted.adminDoc.value,
    assertUserAllowed: async () => {
      if (hoisted.blocked.value) {
        throw new actual.UserBlockedError("USER_BLOCKED", "Your access has been paused.");
      }
    },
  };
});

import { FreeLimitZeroError, reserveQuota } from "@/lib/auth/quota";

const user = { uid: "u1", email: "user@example.com", email_verified: true } as never;
const admin = { uid: "a1", email: "ashwinvjkgi@gmail.com", email_verified: true } as never;

describe("reserveQuota with admin controls", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.adminDoc.value = null;
    hoisted.blocked.value = false;
    hoisted.hasByok.mockResolvedValue(false);
  });

  it("refuses a blocked user before any transaction", async () => {
    hoisted.blocked.value = true;
    await expect(reserveQuota("u1", user, "ppt")).rejects.toMatchObject({
      code: "USER_BLOCKED",
    });
    expect(hoisted.runTransaction).not.toHaveBeenCalled();
  });

  it("refuses a blocked user even when they have their own key", async () => {
    hoisted.blocked.value = true;
    hoisted.hasByok.mockResolvedValue(true);
    await expect(reserveQuota("u1", user, "outline")).rejects.toMatchObject({
      code: "USER_BLOCKED",
    });
  });

  it("treats a per-user limit of 0 as blocking that action", async () => {
    hoisted.adminDoc.value = { limits: { ppt: 0 } };
    await expect(reserveQuota("u1", user, "ppt")).rejects.toBeInstanceOf(FreeLimitZeroError);
    expect(hoisted.runTransaction).not.toHaveBeenCalled();
  });

  it("records usage for admins without limits or a transaction", async () => {
    const result = await reserveQuota("a1", admin, "ppt");
    expect(result.status).toBe("bypassed");
    expect(hoisted.runTransaction).not.toHaveBeenCalled();
    expect(hoisted.batchSet).toHaveBeenCalledTimes(3);
  });
});
