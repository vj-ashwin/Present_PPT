import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  const state = {
    docs: new Map<string, Record<string, unknown>>(),
    deleted: [] as string[],
    recursive: [] as string[],
    audits: [] as Array<Record<string, unknown>>,
    images: [] as string[],
    authCalls: [] as string[],
    record: { uid: "u1", email: "user@example.com", emailVerified: true } as Record<string, unknown>,
  };
  const docRef = (path: string): Record<string, unknown> => ({
    path,
    id: path.split("/").at(-1),
    async get() {
      const data = state.docs.get(path);
      return { exists: data !== undefined, data: () => data };
    },
    async set(data: Record<string, unknown>) {
      state.docs.set(path, { ...(state.docs.get(path) ?? {}), ...data });
    },
    async delete() {
      state.deleted.push(path);
    },
    collection: (name: string) => colRef(`${path}/${name}`),
  });
  const colRef = (path: string): Record<string, unknown> => ({
    doc: (id: string) => docRef(`${path}/${id}`),
    async listDocuments() {
      return path === "users/u1/projects" ? [docRef("users/u1/projects/p1"), docRef("users/u1/projects/p2")] : [];
    },
  });
  return { state, colRef };
});

vi.mock("@/lib/firebase/admin", () => ({
  getAdminDb: () => ({
    collection: (name: string) => h.colRef(name),
    async recursiveDelete(ref: { path: string }) {
      h.state.recursive.push(ref.path);
    },
  }),
  getAdminAuth: () => ({
    getUser: async () => h.state.record,
    updateUser: async (_uid: string, patch: { disabled: boolean }) => {
      h.state.authCalls.push(`disabled:${patch.disabled}`);
    },
    revokeRefreshTokens: async () => {
      h.state.authCalls.push("revoke");
    },
    deleteUser: async () => {
      h.state.authCalls.push("deleteUser");
    },
  }),
}));
vi.mock("firebase-admin/firestore", () => ({
  FieldValue: { serverTimestamp: () => "TS", delete: () => "DELETE", increment: (n: number) => n },
  Timestamp: { fromMillis: (ms: number) => ({ ms, toMillis: () => ms }), now: () => ({}) },
}));
vi.mock("@/lib/admin/audit", () => ({
  writeAudit: async (entry: Record<string, unknown>) => {
    h.state.audits.push(entry);
    return "a1";
  },
}));
vi.mock("@/lib/images/slide-image-storage", () => ({
  projectImagePrefix: (id: string) => `projects/${id}`,
  deleteImagePrefix: async (prefix: string) => {
    h.state.images.push(prefix);
  },
}));
vi.mock("@/lib/generation/key-tiers", () => ({ clearTierCooldown: vi.fn() }));

import { assertTargetAllowed, performUserAction } from "@/lib/admin/actions";

const admin = { uid: "a1", email: "ashwinvjkgi@gmail.com", email_verified: true } as never;

describe("admin user controls", () => {
  beforeEach(() => {
    h.state.docs.clear();
    h.state.deleted.length = 0;
    h.state.recursive.length = 0;
    h.state.audits.length = 0;
    h.state.images.length = 0;
    h.state.authCalls.length = 0;
    h.state.record = { uid: "u1", email: "user@example.com", emailVerified: true };
  });

  it("refuses to act on yourself or another admin", () => {
    expect(() => assertTargetAllowed(admin, { uid: "a1" })).toThrow(/own account/);
    expect(() =>
      assertTargetAllowed(admin, { uid: "x", email: "vidhiyavjv@gmail.com", emailVerified: true }),
    ).toThrow(/Admin accounts/);
    expect(() =>
      assertTargetAllowed(admin, { uid: "x", email: "user@example.com", emailVerified: true }),
    ).not.toThrow();
  });

  it("blocks for a set time, records the reason and writes one audit entry", async () => {
    const now = new Date("2026-12-21T00:00:00Z");
    await performUserAction(admin, "u1", { action: "block", reason: "abuse", hours: 24 }, now);
    expect(h.state.docs.get("admin_users/u1")).toMatchObject({
      blocked: true,
      blockReason: "abuse",
      blockedUntilMs: now.getTime() + 24 * 3600_000,
    });
    expect(h.state.audits).toHaveLength(1);
    expect(h.state.audits[0]).toMatchObject({ action: "block", reason: "abuse" });
    expect(h.state.audits[0]?.before).toMatchObject({ blocked: false });
    expect(h.state.audits[0]?.after).toMatchObject({ blocked: true });
  });

  it("suspends by disabling the account and revoking tokens", async () => {
    await performUserAction(admin, "u1", { action: "suspend", reason: "spam" });
    expect(h.state.authCalls).toEqual(["disabled:true", "revoke"]);
    expect(h.state.docs.get("admin_users/u1")).toMatchObject({ suspended: true });
  });

  it("grants credits for today only and accumulates", async () => {
    const now = new Date("2026-12-21T05:00:00Z");
    await performUserAction(admin, "u1", { action: "grantCredits", reason: "demo", credits: { ppt: 2 } }, now);
    await performUserAction(admin, "u1", { action: "grantCredits", reason: "demo", credits: { ppt: 1 } }, now);
    expect(h.state.docs.get("admin_users/u1")).toMatchObject({ extraToday: { ppt: 3 } });
  });

  it("rejects deleting data when the typed email does not match", async () => {
    await expect(
      performUserAction(admin, "u1", { action: "deleteData", reason: "request", confirmEmail: "other@example.com" }),
    ).rejects.toMatchObject({ status: 400 });
    expect(h.state.recursive).toHaveLength(0);
    expect(h.state.audits).toHaveLength(0);
  });

  it("deletes the whole user tree recursively, including images and summaries", async () => {
    await performUserAction(admin, "u1", {
      action: "deleteData",
      reason: "request",
      confirmEmail: "USER@example.com",
    });
    // recursiveDelete removes every nested subcollection (sources, chunks, embeddings, decks).
    expect(h.state.recursive).toEqual(["users/u1", "admin_users/u1"]);
    expect(h.state.images).toEqual(["projects/p1", "projects/p2"]);
    expect(h.state.authCalls).not.toContain("deleteUser");
    expect(h.state.audits[0]).toMatchObject({ action: "deleteData", target: { uid: "u1", email: "user@example.com" } });
  });

  it("removeUser also deletes the auth account", async () => {
    await performUserAction(admin, "u1", {
      action: "removeUser",
      reason: "request",
      confirmEmail: "user@example.com",
    });
    expect(h.state.authCalls).toContain("deleteUser");
    expect(h.state.recursive).toContain("users/u1");
  });

  it("never reaches the database when the target is an admin", async () => {
    h.state.record = { uid: "u2", email: "vidhiyavjv@gmail.com", emailVerified: true };
    await expect(
      performUserAction(admin, "u2", { action: "block", reason: "test", hours: null }),
    ).rejects.toMatchObject({ status: 403 });
    expect(h.state.docs.size).toBe(0);
  });
});
