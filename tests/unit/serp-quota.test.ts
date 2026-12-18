import { describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({ getAdminDb: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("firebase-admin/firestore", () => ({
  FieldValue: { increment: (value: number) => ({ __inc: value }) },
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: hoisted.getAdminDb }));

import { reserveSerpSearch } from "@/lib/visuals/serp-quota";

function fakeDb() {
  const docs = new Map<string, Record<string, unknown>>();
  const ref = (path: string) => ({
    path,
    get: async () => ({ data: () => docs.get(path) }),
    set: async (data: Record<string, unknown>) => {
      const next = { ...(docs.get(path) ?? {}) };
      for (const [key, value] of Object.entries(data)) {
        next[key] =
          value && typeof value === "object" && "__inc" in value
            ? (Number(next[key] ?? 0) || 0) + (value as { __inc: number }).__inc
            : value;
      }
      docs.set(path, next);
    },
  });
  const db = {
    collection: () => ({
      doc: (uid: string) => ({
        collection: (name: string) => ({
          doc: (id: string) => ref(`${uid}/${name}/${id}`),
        }),
      }),
    }),
    runTransaction: async (
      cb: (t: {
        get: (r: { get: () => Promise<unknown> }) => Promise<unknown>;
        set: (r: { set: (d: Record<string, unknown>) => Promise<void> }, d: Record<string, unknown>) => void;
      }) => Promise<unknown>,
    ) =>
      cb({
        get: (r) => r.get(),
        set: (r, d) => void r.set(d),
      }),
  };
  return { db, docs };
}

describe("Google image search daily cap", () => {
  it("allows searches up to the cap, then returns 429", async () => {
    const { db } = fakeDb();
    hoisted.getAdminDb.mockReturnValue(db);

    await reserveSerpSearch("u1", 2);
    await reserveSerpSearch("u1", 2);
    await expect(reserveSerpSearch("u1", 2)).rejects.toMatchObject({ status: 429 });
  });

  it("tracks users separately and never touches AI counters", async () => {
    const { db, docs } = fakeDb();
    hoisted.getAdminDb.mockReturnValue(db);

    await reserveSerpSearch("a", 1);
    await reserveSerpSearch("b", 1);
    expect([...docs.keys()].every((key) => key.includes("/serpUsage/"))).toBe(true);
  });

  it("a refund frees the slot after a failed search", async () => {
    const { db } = fakeDb();
    hoisted.getAdminDb.mockReturnValue(db);

    const refund = await reserveSerpSearch("u", 1);
    await refund();
    await expect(reserveSerpSearch("u", 1)).resolves.toBeTypeOf("function");
  });
});
