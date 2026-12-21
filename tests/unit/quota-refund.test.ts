import { beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  getAdminDb: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/firebase/admin", () => ({
  getAdminDb: hoisted.getAdminDb,
  getAdminAuth: vi.fn(),
}));
vi.mock("@/lib/auth/byok", () => ({
  hasByokKey: vi.fn(async () => false),
  loadByokKeys: vi.fn(async () => ({})),
}));
vi.mock("firebase-admin/firestore", () => ({
  FieldValue: {
    increment: (value: number) => ({ __increment: value }),
    serverTimestamp: () => "SERVER_TIMESTAMP",
  },
}));

import { refundQuota } from "@/lib/auth/quota";

type DocData = Record<string, unknown>;

function createFakeDb(initial: Record<string, DocData>) {
  const docs = new Map<string, DocData>(Object.entries(initial));
  const writes: Array<{ path: string; data: DocData }> = [];

  const makeDoc = (path: string): Record<string, unknown> => ({
    path,
    id: path.slice(path.lastIndexOf("/") + 1),
    collection(name: string) {
      return makeCollection(`${path}/${name}`);
    },
    async get() {
      const data = docs.get(path);
      return { exists: data !== undefined, data: () => data };
    },
  });

  const makeCollection = (base: string): Record<string, unknown> => ({
    doc(id?: string) {
      return makeDoc(`${base}/${id ?? "auto-id"}`);
    },
  });

  const db = {
    collection(name: string) {
      return makeCollection(name);
    },
    async runTransaction(
      callback: (transaction: {
        get: (ref: { get: () => Promise<unknown> }) => Promise<unknown>;
        set: (ref: { path: string }, data: DocData) => void;
      }) => Promise<unknown>,
    ) {
      const staged: Array<{ path: string; data: DocData }> = [];
      const transaction = {
        get(ref: { get: () => Promise<unknown> }) {
          return ref.get();
        },
        set(ref: { path: string }, data: DocData) {
          staged.push({ path: ref.path, data });
        },
      };
      const result = await callback(transaction);
      for (const write of staged) {
        const existing = docs.get(write.path) ?? {};
        docs.set(write.path, { ...existing, ...write.data });
        // Admin-panel summaries are asserted in admin-access tests, not here.
          if (!/admin_(users|daily)/.test(write.path)) writes.push(write);
      }
      return result;
    },
  };

  return { db, writes };
}

const NOW = new Date("2026-12-16T10:00:00.000Z");
const DATE = "2026-12-16";
const NESTED = `users/user-1/usage/${DATE}`;
const LEGACY = `usage/user-1_${DATE}`;
const GLOBAL = `usage_global/${DATE}`;

describe("quota refunds", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("refunds a reserved outline credit across diagnostic mirrors", async () => {
    const { db, writes } = createFakeDb({
      [NESTED]: { outlineCount: 1 },
      [LEGACY]: { outlineCount: 1 },
    });
    hoisted.getAdminDb.mockReturnValue(db);

    await refundQuota("user-1", "outline", NOW);

    expect(writes).toHaveLength(2);
    expect(writes[0]).toMatchObject({
      path: NESTED,
      data: { outlineCount: 0 },
    });
    expect(writes[1]).toMatchObject({
      path: LEGACY,
      data: { outlineCount: 0 },
    });
  });

  it("never drives a counter below zero when a mirror is already empty", async () => {
    const { db, writes } = createFakeDb({
      [NESTED]: { outlineCount: 0 },
      [LEGACY]: { outlineCount: 1 },
    });
    hoisted.getAdminDb.mockReturnValue(db);

    await refundQuota("user-1", "outline", NOW);

    expect(writes).toEqual([
      expect.objectContaining({
        path: LEGACY,
        data: expect.objectContaining({ outlineCount: 0 }),
      }),
    ]);
  });

  it("is idempotent when a refund runs twice for the same reserved credit", async () => {
    const { db, writes } = createFakeDb({
      [NESTED]: { outlineCount: 1 },
      [LEGACY]: { outlineCount: 1 },
    });
    hoisted.getAdminDb.mockReturnValue(db);

    await refundQuota("user-1", "outline", NOW);
    expect(writes).toHaveLength(2);

    await refundQuota("user-1", "outline", NOW);
    expect(writes).toHaveLength(2);
    expect(writes.every((write) => write.data.outlineCount === 0)).toBe(true);
  });

  it("refunds aiCall credits including the global counter", async () => {
    const { db, writes } = createFakeDb({
      [NESTED]: { aiCalls: 2 },
      [LEGACY]: { aiCalls: 2 },
      [GLOBAL]: { aiCalls: 5 },
    });
    hoisted.getAdminDb.mockReturnValue(db);

    await refundQuota("user-1", "aiCall", NOW);

    expect(writes).toHaveLength(3);
    expect(writes).toEqual([
      expect.objectContaining({
        path: NESTED,
        data: expect.objectContaining({ aiCalls: 1 }),
      }),
      expect.objectContaining({
        path: LEGACY,
        data: expect.objectContaining({ aiCalls: 1 }),
      }),
      expect.objectContaining({
        path: GLOBAL,
        data: expect.objectContaining({ aiCalls: 4 }),
      }),
    ]);
  });

  it("does not write zero counters when no credit was reserved", async () => {
    const { db, writes } = createFakeDb({});
    hoisted.getAdminDb.mockReturnValue(db);

    await refundQuota("user-1", "ppt", NOW);

    expect(writes).toHaveLength(0);
  });
});
