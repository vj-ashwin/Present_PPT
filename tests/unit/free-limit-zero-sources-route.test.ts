import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import { FREE_LIMIT_ZERO_MESSAGE } from "@/config/limit-copy";

const hoisted = vi.hoisted(() => ({
  getAdminDb: vi.fn(),
  verifyIdToken: vi.fn(async () => ({ uid: "user-1", email_verified: false })),
  reserveQuota: vi.fn(),
  refundQuota: vi.fn(),
  assertFreeActionEnabled: vi.fn(),
  getAdapters: vi.fn(),
  ingest: vi.fn(),
  embedTexts: vi.fn(),
  summarizeEmbeddingProviders: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("firebase-admin/firestore", () => ({
  FieldValue: {
    serverTimestamp: () => "SERVER_TS",
    increment: (value: number) => ({ __increment: value }),
  },
  FieldPath: {
    documentId: () => "__name__",
  },
}));

vi.mock("@/lib/firebase/admin", () => ({
  getAdminDb: hoisted.getAdminDb,
  getAdminAuth: () => ({ verifyIdToken: hoisted.verifyIdToken }),
  getAdminStorage: vi.fn(),
}));

vi.mock("@/lib/auth/quota", () => ({
  assertFreeActionEnabled: hoisted.assertFreeActionEnabled,
  reserveQuota: hoisted.reserveQuota,
  refundQuota: hoisted.refundQuota,
}));

vi.mock("@/lib/firebase/bulk-delete", () => ({
  BulkDeleteError: class BulkDeleteError extends Error {},
  collectQueryReferences: vi.fn(),
  deleteReferences: vi.fn(),
}));

vi.mock("@/lib/sources/registry", () => ({
  getAdapters: hoisted.getAdapters,
}));

vi.mock("@/lib/retrieval/embedding", () => ({
  embedTexts: hoisted.embedTexts,
  summarizeEmbeddingProviders: hoisted.summarizeEmbeddingProviders,
}));

import { POST as sourcesPost } from "@/app/api/projects/[projectId]/sources/route";

type DocData = Record<string, unknown>;

const PROJECT_PATH = "users/user-1/projects/proj-1";
const context = { params: Promise.resolve({ projectId: "proj-1" }) };

function freeLimitZero(action: string) {
  return Object.assign(new Error(FREE_LIMIT_ZERO_MESSAGE), {
    code: "FREE_LIMIT_ZERO",
    action,
  });
}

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
    async set(data: DocData) {
      writes.push({ path, data });
      docs.set(path, { ...(docs.get(path) ?? {}), ...data });
    },
    async update(data: DocData) {
      writes.push({ path, data });
      docs.set(path, { ...(docs.get(path) ?? {}), ...data });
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
  };

  return { db, writes };
}

function jsonRequest(url: string, method: string, body: unknown): NextRequest {
  return new Request(url, {
    method,
    headers: {
      "content-type": "application/json",
      authorization: "Bearer test-token",
    },
    body: JSON.stringify(body),
  }) as unknown as NextRequest;
}

function formRequest(url: string, form: FormData): NextRequest {
  return new Request(url, {
    method: "POST",
    headers: { authorization: "Bearer test-token" },
    body: form,
  }) as unknown as NextRequest;
}

describe("source routes with zero free daily limits", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.reserveQuota.mockRejectedValue(freeLimitZero("source"));
    hoisted.refundQuota.mockResolvedValue(undefined);
    hoisted.assertFreeActionEnabled.mockRejectedValue(freeLimitZero("source"));
    hoisted.getAdapters.mockReturnValue({
      article: { ingest: hoisted.ingest },
      youtube: { ingest: hoisted.ingest },
      pdf: { ingest: hoisted.ingest },
      docx: { ingest: hoisted.ingest },
      pptx: { ingest: hoisted.ingest },
    });
  });

  it("blocks split-upload init before creating a source or calling adapters/embeddings", async () => {
    const { db, writes } = createFakeDb({ [PROJECT_PATH]: {} });
    hoisted.getAdminDb.mockReturnValue(db);

    const response = await sourcesPost(
      jsonRequest("http://localhost/api/projects/proj-1/sources", "POST", {
        action: "init",
        type: "pdf",
        fileName: "notes.pdf",
        fileSize: 1024,
        totalParts: 1,
      }),
      context,
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      code: "FREE_LIMIT_ZERO",
      error: FREE_LIMIT_ZERO_MESSAGE,
      action: "source",
    });
    expect(hoisted.reserveQuota).toHaveBeenCalledWith(
      "user-1",
      expect.anything(),
      "source",
    );
    expect(writes).toEqual([]);
    expect(hoisted.getAdapters).not.toHaveBeenCalled();
    expect(hoisted.ingest).not.toHaveBeenCalled();
    expect(hoisted.embedTexts).not.toHaveBeenCalled();
    expect(hoisted.refundQuota).not.toHaveBeenCalled();
  });

  it("blocks direct source upload before adapters, embeddings, or source writes", async () => {
    const { db, writes } = createFakeDb({ [PROJECT_PATH]: {} });
    hoisted.getAdminDb.mockReturnValue(db);

    const form = new FormData();
    form.append("type", "article");
    form.append("url", "https://example.com/lesson");

    const response = await sourcesPost(
      formRequest("http://localhost/api/projects/proj-1/sources", form),
      context,
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      code: "FREE_LIMIT_ZERO",
      error: FREE_LIMIT_ZERO_MESSAGE,
      action: "source",
    });
    expect(hoisted.getAdapters).not.toHaveBeenCalled();
    expect(hoisted.ingest).not.toHaveBeenCalled();
    expect(hoisted.embedTexts).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
    expect(hoisted.refundQuota).not.toHaveBeenCalled();
  });

  it("blocks split-upload parts for an in-progress source before adapters or embeddings", async () => {
    const { db, writes } = createFakeDb({
      [PROJECT_PATH]: {},
      [`${PROJECT_PATH}/sources/parent-1`]: {
        type: "pdf",
        status: "processing",
        totalParts: 2,
        partsCompleted: 0,
        fileName: "book.pdf",
        url: null,
      },
    });
    hoisted.getAdminDb.mockReturnValue(db);

    const form = new FormData();
    form.append("parentSourceId", "parent-1");
    form.append("partIndex", "1");
    form.append("pageOffset", "0");
    form.append(
      "file",
      new File([new Uint8Array([1, 2, 3])], "part-1.pdf", {
        type: "application/pdf",
      }),
    );

    const response = await sourcesPost(
      formRequest("http://localhost/api/projects/proj-1/sources", form),
      context,
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      code: "FREE_LIMIT_ZERO",
      error: FREE_LIMIT_ZERO_MESSAGE,
      action: "source",
    });
    expect(hoisted.assertFreeActionEnabled).toHaveBeenCalledWith(
      "user-1",
      expect.anything(),
      "source",
    );
    expect(hoisted.getAdapters).not.toHaveBeenCalled();
    expect(hoisted.ingest).not.toHaveBeenCalled();
    expect(hoisted.embedTexts).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
    expect(hoisted.refundQuota).not.toHaveBeenCalled();
  });

  it("blocks reprocessing an existing failed source before adapters or embeddings", async () => {
    const { db, writes } = createFakeDb({
      [PROJECT_PATH]: {},
      [`${PROJECT_PATH}/sources/source-1`]: {
        type: "article",
        status: "failed",
        url: "https://example.com/lesson",
        fileName: null,
      },
    });
    hoisted.getAdminDb.mockReturnValue(db);

    const form = new FormData();
    form.append("sourceId", "source-1");
    form.append("type", "article");
    form.append("url", "https://example.com/lesson");

    const response = await sourcesPost(
      formRequest("http://localhost/api/projects/proj-1/sources", form),
      context,
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      code: "FREE_LIMIT_ZERO",
      error: FREE_LIMIT_ZERO_MESSAGE,
      action: "source",
    });
    expect(hoisted.getAdapters).not.toHaveBeenCalled();
    expect(hoisted.ingest).not.toHaveBeenCalled();
    expect(hoisted.embedTexts).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
    expect(hoisted.refundQuota).not.toHaveBeenCalled();
  });
});
