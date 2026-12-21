import { beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  docs: new Map<string, Record<string, unknown>>(),
  added: [] as Array<Record<string, unknown>>,
  retentionDays: 30,
}));

vi.mock("@/lib/firebase/admin", () => ({
  getAdminAuth: vi.fn(),
  getAdminDb: () => ({
    collection: (name: string) => ({
      doc: (id: string) => ({
        async get() {
          const data = hoisted.docs.get(`${name}/${id}`);
          return { exists: data !== undefined, data: () => data };
        },
      }),
      async add(data: Record<string, unknown>) {
        hoisted.added.push(data);
        return { id: "log-1" };
      },
    }),
  }),
}));
vi.mock("firebase-admin/firestore", () => ({
  Timestamp: { fromMillis: (ms: number) => ({ ms }) },
  FieldValue: { serverTimestamp: () => "TS", increment: (n: number) => n },
}));
vi.mock("@/lib/admin/settings", () => ({
  getAdminSettings: async () => ({
    logRetentionDays: hoisted.retentionDays,
    pauseFreeGeneration: false,
    maintenanceMessage: null,
  }),
}));

async function realAccess() {
  return vi.importActual<typeof import("@/lib/admin/access")>("@/lib/admin/access");
}
async function realLogs() {
  return vi.importActual<typeof import("@/lib/admin/logs")>("@/lib/admin/logs");
}

describe("assertUserAllowed", () => {
  beforeEach(async () => {
    hoisted.docs.clear();
    hoisted.added.length = 0;
    (await realAccess()).invalidateAdminUserCache();
  });

  it("lets an unrecorded user through", async () => {
    const { assertUserAllowed } = await realAccess();
    await expect(
      assertUserAllowed("u1", { isAdmin: false, hasOwnKey: false }),
    ).resolves.toBeUndefined();
  });

  it("blocks a blocked user with a clear message and the admin contact", async () => {
    hoisted.docs.set("admin_users/u2", { blocked: true, blockReason: "abuse" });
    const { assertUserAllowed, UserBlockedError } = await realAccess();
    const error = await assertUserAllowed("u2", { isAdmin: false, hasOwnKey: true }).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(UserBlockedError);
    expect(error).toMatchObject({ code: "USER_BLOCKED" });
    expect((error as Error).message).toMatch(/paused by the administrator: abuse/);
    expect((error as Error).message).toMatch(/Contact .+@/);
  });

  it("never blocks an admin even if a record says blocked", async () => {
    hoisted.docs.set("admin_users/a1", { blocked: true });
    const { assertUserAllowed } = await realAccess();
    await expect(
      assertUserAllowed("a1", { isAdmin: true, hasOwnKey: false }),
    ).resolves.toBeUndefined();
  });

  it("stops an own-key-only user from reaching server keys", async () => {
    hoisted.docs.set("admin_users/u3", { ownKeyOnly: true });
    const { assertNotOwnKeyOnly } = await realAccess();
    await expect(assertNotOwnKeyOnly("u3")).rejects.toMatchObject({
      code: "OWN_KEY_REQUIRED",
    });
  });
});

describe("logActivity", () => {
  beforeEach(() => {
    hoisted.added.length = 0;
    hoisted.retentionDays = 30;
  });

  it("stores codes and ids only, never free text", async () => {
    const { logActivity } = await realLogs();
    await logActivity({
      uid: "u1",
      event: "action_failed",
      outcome: "failed",
      action: "ppt",
      errorCode: "Bearer abc.def secret prompt here",
      model: "gemini-test",
    });
    const entry = hoisted.added[0];
    expect(entry).toMatchObject({ uid: "u1", event: "action_failed", action: "ppt", model: "gemini-test" });
    expect(entry?.errorCode).toBeNull();
    expect(JSON.stringify(entry)).not.toMatch(/Bearer|secret/);
  });

  it("sets expiresAt from the admin-chosen retention", async () => {
    hoisted.retentionDays = 7;
    const { logActivity } = await realLogs();
    await logActivity({ uid: null, event: "export", outcome: "ok" });
    const entry = hoisted.added[0] as { createdAt: { ms: number }; expiresAt: { ms: number } };
    expect(entry.expiresAt.ms - entry.createdAt.ms).toBe(7 * 24 * 60 * 60 * 1000);
  });
});
