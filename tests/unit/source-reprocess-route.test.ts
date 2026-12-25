import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import { createFakeFirestore } from "../helpers/fake-firestore";

const hoisted = vi.hoisted(() => ({
  getAdminDb: vi.fn(),
  reserveQuota: vi.fn(),
  refundQuota: vi.fn(),
  ingest: vi.fn(),
  embedTexts: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("firebase-admin/firestore", () => ({
  FieldValue: { serverTimestamp: () => "TS", increment: (value: number) => value },
  FieldPath: { documentId: () => "__name__" },
}));
vi.mock("@/lib/firebase/admin", () => ({
  getAdminDb: hoisted.getAdminDb,
  getAdminAuth: () => ({ verifyIdToken: async () => ({ uid: "u", auth_time: 1 }) }),
  getAdminStorage: vi.fn(),
}));
vi.mock("@/lib/auth/quota", () => ({
  assertFreeActionEnabled: vi.fn(),
  reserveQuota: hoisted.reserveQuota,
  refundQuota: hoisted.refundQuota,
}));
vi.mock("@/lib/firebase/bulk-delete", () => ({
  BulkDeleteError: class BulkDeleteError extends Error {},
  collectQueryReferences: async (query: {
    get: () => Promise<{ docs: Array<{ ref: unknown }> }>;
  }) => (await query.get()).docs.map((doc) => doc.ref),
  deleteReferences: async (_db: unknown, refs: Array<{ delete: () => Promise<void> }>) => {
    for (const ref of refs) await ref.delete();
  },
}));
vi.mock("@/lib/sources/registry", () => ({
  getAdapters: () => ({ article: { ingest: hoisted.ingest } }),
}));
vi.mock("@/lib/retrieval/embedding", () => ({
  embedTexts: hoisted.embedTexts,
  summarizeEmbeddingProviders: () => "gemini",
}));

import { POST } from "@/app/api/projects/[projectId]/sources/route";

const PROJECT = "users/u/projects/p";
const SOURCE = `${PROJECT}/sources/s1`;
const OLD_CHUNK = `${PROJECT}/chunks/old-1`;
const context = { params: Promise.resolve({ projectId: "p" }) };

function setup(source: Record<string, unknown>) {
  const fake = createFakeFirestore({
    [PROJECT]: { title: "P" },
    [SOURCE]: source,
    [OLD_CHUNK]: { sourceId: "s1", text: "old" },
  });
  hoisted.getAdminDb.mockReturnValue(fake.db);
  return fake;
}

function send(body: BodyInit, headers: Record<string, string> = {}) {
  return POST(
    new Request("http://localhost/api/projects/p/sources", {
      method: "POST",
      headers: { authorization: "Bearer t", ...headers },
      body,
    }) as unknown as NextRequest,
    context,
  );
}

function reprocess() {
  const form = new FormData();
  form.append("sourceId", "s1");
  form.append("type", "article");
  form.append("url", "https://example.com/lesson");
  return send(form);
}

const reportFailed = () =>
  send(
    JSON.stringify({ action: "finalize", parentSourceId: "s1", status: "failed" }),
    { "content-type": "application/json" },
  );

const READY = {
  type: "article",
  status: "ready",
  url: "https://example.com/lesson",
  chunkCount: 1,
};

describe("reprocessing a source", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    hoisted.ingest.mockResolvedValue([
      {
        text: "new",
        sourceId: "",
        location: { kind: "url", url: "https://example.com/lesson" },
        headingPath: ["Lesson"],
      },
    ]);
    hoisted.embedTexts.mockResolvedValue([
      { embedding: [0.1, 0.2], provider: "gemini", model: "m", dimensions: 2 },
    ]);
  });

  it("keeps the working content when embedding fails", async () => {
    const { docs } = setup(READY);
    hoisted.embedTexts.mockRejectedValue(new Error("Embedding quota"));

    const response = await reprocess();

    expect(response.status).toBe(422);
    expect(docs.has(OLD_CHUNK)).toBe(true);
    expect(docs.get(SOURCE)).toMatchObject({ status: "ready", chunkCount: 1 });
    expect(hoisted.refundQuota).toHaveBeenCalledTimes(1);
  });

  it("changes nothing when the account is blocked", async () => {
    const { docs } = setup(READY);
    hoisted.reserveQuota.mockRejectedValue(new Error("blocked"));

    await reprocess();

    expect(docs.has(OLD_CHUNK)).toBe(true);
    expect(docs.get(SOURCE)).toEqual(READY);
    expect(hoisted.refundQuota).not.toHaveBeenCalled();
  });

  it("replaces the old content once the new content is stored", async () => {
    const { docs } = setup(READY);

    const response = await reprocess();

    expect(response.status).toBe(200);
    expect(docs.has(OLD_CHUNK)).toBe(false);
    const texts = [...docs]
      .filter(([path]) => path.startsWith(`${PROJECT}/chunks/`))
      .map(([, data]) => data.text);
    expect(texts).toEqual(["new"]);
    expect(hoisted.embedTexts.mock.calls[0][2]).toBe("u");
  });
});

describe("reporting an upload as failed", () => {
  beforeEach(() => vi.resetAllMocks());

  it("refunds one charge only once", async () => {
    setup({ type: "pdf", status: "processing", totalParts: 2, partsCompleted: 0, quotaCharged: true });

    await reportFailed();
    await reportFailed();

    expect(hoisted.refundQuota).toHaveBeenCalledTimes(1);
  });

  it("refuses a finished source", async () => {
    const { docs } = setup({ type: "pdf", status: "ready", totalParts: 1, partsCompleted: 1, quotaCharged: true });

    const response = await reportFailed();

    expect(response.status).toBe(409);
    expect(docs.get(SOURCE)?.status).toBe("ready");
    expect(hoisted.refundQuota).not.toHaveBeenCalled();
  });
});
