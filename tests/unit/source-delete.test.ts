import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  getAdminDb: vi.fn(),
  getAdminStorage: vi.fn(),
  requireUserId: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@/lib/firebase/api-auth", () => {
  class ApiError extends Error {
    constructor(
      message: string,
      readonly status: number,
    ) {
      super(message);
      this.name = "ApiError";
    }
  }

  return {
    ApiError,
    requireUserId: hoisted.requireUserId,
    requireVerifiedToken: vi.fn(),
    errorResponse: (error: unknown, fallbackStatus = 500) => {
      const status = error instanceof ApiError ? error.status : fallbackStatus;
      const message =
        error instanceof ApiError
          ? error.message
          : "The server could not complete this request.";
      return new Response(JSON.stringify({ error: message }), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    },
  };
});

vi.mock("@/lib/firebase/admin", () => ({
  getAdminDb: hoisted.getAdminDb,
  getAdminStorage: hoisted.getAdminStorage,
}));

vi.mock("@/lib/auth/quota", () => ({
  assertFreeActionEnabled: vi.fn(),
  reserveQuota: vi.fn(),
  refundQuota: vi.fn(),
}));

vi.mock("@/lib/sources/registry", () => ({
  getAdapters: vi.fn(),
}));

vi.mock("@/lib/retrieval/embedding", () => ({
  embedTexts: vi.fn(),
  summarizeEmbeddingProviders: vi.fn(),
}));

vi.mock("firebase-admin/firestore", () => ({
  FieldValue: {
    serverTimestamp: () => "server-timestamp",
  },
  FieldPath: {
    documentId: () => "__name__",
  },
}));

import { DELETE } from "@/app/api/projects/[projectId]/sources/route";

/** Mirrors MAX_BATCH_SIZE in @google-cloud/firestore bulk-writer.js. */
const BULK_WRITER_MAX_COMMIT = 20;
const EMBEDDING_DIMENSIONS = 768;

type FirestoreState = {
  sourceData: Record<string, unknown> | null;
  chunks: Array<Record<string, unknown>>;
  sourceParts: Array<Record<string, unknown>>;
  projectParts: Array<Record<string, unknown>>;
  bulkCommitSizes: number[];
  bulkWriterCount: number;
  selectMasks: Array<{ path: string; fields: string[] }>;
  deletedPaths: string[];
  sourceDeleted: boolean;
  chunkPages: number;
  attempts: Record<string, number>;
  failures: Map<string, { code: number; remaining: number }>;
};

const PROJECT_PATH = "users/user-1/projects/project-1";
const SOURCE_ID = "source-1";
const SOURCE_PATH = `${PROJECT_PATH}/sources/${SOURCE_ID}`;

function makeDocs(
  basePath: string,
  rows: Array<Record<string, unknown>>,
  selectedFields?: string[],
): Array<{
  id: string;
  data: () => Record<string, unknown>;
  ref: { id: string; path: string };
}> {
  return rows.map((row, index) => {
    const id = typeof row.id === "string" ? row.id : `doc-${index + 1}`;
    const data: Record<string, unknown> = selectedFields
      ? Object.fromEntries(
          selectedFields
            .filter((field) => field in row)
            .map((field) => [field, row[field]]),
        )
      : { ...row };
    delete data.id;
    return {
      id,
      data: () => data,
      ref: { id, path: `${basePath}/${id}` },
    };
  });
}

/** Gives every row a stable id before paging so startAfter keeps matching. */
function normalizeRows(
  rows: Array<Record<string, unknown>>,
): Array<Record<string, unknown>> {
  return rows.map((row, index) => ({
    ...row,
    id: typeof row.id === "string" ? row.id : `doc-${index + 1}`,
  }));
}

function createAdminDb(state: FirestoreState) {
  const createQueryCollection = (
    basePath: string,
    sourceRows: Array<Record<string, unknown>>,
  ) => {
    const rows = normalizeRows(sourceRows);
    let matched = rows;
    let selectedFields: string[] | undefined;
    let limitCount = Number.POSITIVE_INFINITY;
    let afterId: string | null = null;

    const query = {
      where(field: string, operator: string, value: unknown) {
        if (operator !== "==") {
          throw new Error(`Unexpected operator: ${operator}`);
        }
        matched = matched.filter((row) => row[field] === value);
        return query;
      },
      select(...fieldPaths: string[]) {
        selectedFields = fieldPaths;
        state.selectMasks.push({ path: basePath, fields: fieldPaths });
        return query;
      },
      orderBy() {
        return query;
      },
      limit(count: number) {
        limitCount = count;
        return query;
      },
      startAfter(document: { id: string }) {
        afterId = document.id;
        return query;
      },
      async get() {
        if (basePath === `${PROJECT_PATH}/chunks`) {
          state.chunkPages += 1;
        }
        const startIndex = afterId
          ? matched.findIndex((row) => row.id === afterId) + 1
          : 0;
        return {
          docs: makeDocs(
            basePath,
            matched.slice(startIndex, startIndex + limitCount),
            selectedFields,
          ),
        };
      },
    };

    return query;
  };

  const createBulkWriter = () => {
    state.bulkWriterCount += 1;

    let shouldRetry:
      | ((error: {
          code: number;
          failedAttempts: number;
          documentRef: { path: string };
        }) => boolean)
      | undefined;
    let pending: string[] = [];
    const inFlight: Array<Promise<void>> = [];

    const flush = () => {
      if (pending.length === 0) return;
      state.bulkCommitSizes.push(pending.length);
      pending = [];
    };

    const attempt = (path: string): Promise<void> =>
      new Promise<void>((resolve, reject) => {
        const run = (failedAttempts: number) => {
          state.attempts[path] = (state.attempts[path] ?? 0) + 1;
          const plan = state.failures.get(path);
          if (plan && plan.remaining > 0) {
            plan.remaining -= 1;
            const error = {
              code: plan.code,
              message: `simulated grpc status ${plan.code}`,
              documentRef: { path },
              failedAttempts: failedAttempts + 1,
            };
            if (shouldRetry?.(error)) {
              run(failedAttempts + 1);
              return;
            }
            reject(error);
            return;
          }

          state.deletedPaths.push(path);
          resolve();
        };

        run(0);
      });

    return {
      onWriteError(callback: typeof shouldRetry) {
        shouldRetry = callback;
      },
      delete(reference: { path: string }) {
        const promise = attempt(reference.path);
        inFlight.push(promise);
        pending.push(reference.path);
        if (pending.length >= BULK_WRITER_MAX_COMMIT) {
          flush();
        }
        return promise;
      },
      async close() {
        flush();
        await Promise.allSettled(inFlight);
      },
    };
  };

  const sourceRef = {
    id: SOURCE_ID,
    path: SOURCE_PATH,
    async get() {
      return {
        exists: state.sourceData !== null,
        data: () => state.sourceData ?? {},
      };
    },
    async delete() {
      state.sourceDeleted = true;
      state.deletedPaths.push(SOURCE_PATH);
      state.sourceData = null;
    },
    collection(name: string) {
      if (name !== "parts") {
        throw new Error(`Unexpected source subcollection: ${name}`);
      }
      return createQueryCollection(`${SOURCE_PATH}/parts`, state.sourceParts);
    },
  };

  const projectRef = {
    id: "project-1",
    path: PROJECT_PATH,
    collection(name: string) {
      if (name === "sources") {
        return {
          doc(id: string) {
            if (id !== SOURCE_ID) {
              throw new Error(`Unexpected source id: ${id}`);
            }
            return sourceRef;
          },
        };
      }
      if (name === "chunks") {
        return createQueryCollection(`${PROJECT_PATH}/chunks`, state.chunks);
      }
      if (name === "parts") {
        return createQueryCollection(`${PROJECT_PATH}/parts`, state.projectParts);
      }
      if (name === "embeddings") {
        return createQueryCollection(`${PROJECT_PATH}/embeddings`, []);
      }
      throw new Error(`Unexpected project collection: ${name}`);
    },
  };

  return {
    collection(name: string) {
      if (name !== "users") {
        throw new Error(`Unexpected root collection: ${name}`);
      }
      return {
        doc(uid: string) {
          if (uid !== "user-1") {
            throw new Error(`Unexpected uid: ${uid}`);
          }
          return {
            collection(subcollection: string) {
              if (subcollection !== "projects") {
                throw new Error(`Unexpected user collection: ${subcollection}`);
              }
              return {
                doc(projectId: string) {
                  if (projectId !== "project-1") {
                    throw new Error(`Unexpected project id: ${projectId}`);
                  }
                  return projectRef;
                },
              };
            },
          };
        },
      };
    },
    bulkWriter: createBulkWriter,
  };
}

function makeRequest(): Parameters<typeof DELETE>[0] {
  return {
    headers: new Headers({ authorization: "Bearer test-token" }),
    nextUrl: new URL(
      "http://localhost/api/projects/project-1/sources?sourceId=source-1",
    ),
  } as unknown as Parameters<typeof DELETE>[0];
}

function makeContext(): Parameters<typeof DELETE>[1] {
  return {
    params: Promise.resolve({ projectId: "project-1" }),
  } as unknown as Parameters<typeof DELETE>[1];
}

function makeState(
  overrides: Partial<FirestoreState> = {},
): FirestoreState {
  return {
    sourceData: null,
    chunks: [],
    sourceParts: [],
    projectParts: [],
    bulkCommitSizes: [],
    bulkWriterCount: 0,
    selectMasks: [],
    deletedPaths: [],
    sourceDeleted: false,
    chunkPages: 0,
    attempts: {},
    failures: new Map(),
    ...overrides,
  };
}

function makeChunks(
  count: number,
  overrides: Record<string, unknown> = {},
): Array<Record<string, unknown>> {
  return Array.from({ length: count }, (_, index) => ({
    id: `chunk-${index}`,
    sourceId: SOURCE_ID,
    text: `Chunk ${index} text`,
    embedding: Array.from(
      { length: EMBEDDING_DIMENSIONS },
      (_, position) => (position % 7) / 7,
    ),
    ...overrides,
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
  hoisted.requireUserId.mockResolvedValue("user-1");
  vi.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("DELETE /api/projects/[projectId]/sources", () => {
  it("deletes a failed multi-part source with zero chunks without creating a bulk writer", async () => {
    const state = makeState({
      sourceData: {
        type: "pdf",
        name: "Large textbook.pdf",
        status: "failed",
        totalParts: 13,
        partsCompleted: 7,
        chunkCount: 0,
        error: "Gemini embeddings failed. No chunks were saved",
      },
    });
    hoisted.getAdminDb.mockReturnValue(createAdminDb(state));

    const response = await DELETE(makeRequest(), makeContext());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(state.bulkWriterCount).toBe(0);
    expect(state.bulkCommitSizes).toEqual([]);
    expect(state.sourceDeleted).toBe(true);
    expect(state.deletedPaths).toEqual([SOURCE_PATH]);
    expect(hoisted.getAdminStorage).not.toHaveBeenCalled();
  });

  it("removes orphaned chunks even when the failed source reports zero chunks", async () => {
    const state = makeState({
      sourceData: {
        type: "pdf",
        status: "failed",
        totalParts: 13,
        partsCompleted: 7,
        chunkCount: 0,
      },
      chunks: makeChunks(3),
    });
    hoisted.getAdminDb.mockReturnValue(createAdminDb(state));

    const response = await DELETE(makeRequest(), makeContext());

    expect(response.status).toBe(200);
    expect(state.deletedPaths).toEqual([
      `${PROJECT_PATH}/chunks/chunk-0`,
      `${PROJECT_PATH}/chunks/chunk-1`,
      `${PROJECT_PATH}/chunks/chunk-2`,
      SOURCE_PATH,
    ]);
    expect(state.sourceDeleted).toBe(true);
  });

  it("deletes hundreds of embedded chunks through BulkWriter commits of at most 20 writes", async () => {
    const state = makeState({
      sourceData: { type: "pdf", status: "ready", chunkCount: 650 },
      chunks: makeChunks(650),
    });
    hoisted.getAdminDb.mockReturnValue(createAdminDb(state));

    const response = await DELETE(makeRequest(), makeContext());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });

    // BulkWriter owns the commit size; never the 100-write WriteBatch slices.
    expect(state.bulkCommitSizes.length).toBe(Math.ceil(650 / 20));
    expect(state.bulkCommitSizes.every((size) => size <= 20)).toBe(true);
    expect(state.bulkCommitSizes.reduce((total, size) => total + size, 0)).toBe(
      650,
    );

    // The embedding field is never downloaded: an empty field mask is used and
    // references are paged at 200 documents per query.
    expect(state.selectMasks).toContainEqual({
      path: `${PROJECT_PATH}/chunks`,
      fields: [],
    });
    expect(state.chunkPages).toBe(4);

    expect(state.deletedPaths).toHaveLength(651);
    expect(state.deletedPaths[state.deletedPaths.length - 1]).toBe(
      SOURCE_PATH,
    );
    expect(state.sourceDeleted).toBe(true);
  });

  it("cleans partial part records and ignores storage object-not-found errors", async () => {
    const state = makeState({
      sourceData: {
        type: "pdf",
        name: "Large textbook.pdf",
        status: "failed",
        totalParts: 4,
        partsCompleted: 1,
        chunkCount: 0,
        storagePath: "sources/source-1/original.pdf",
      },
      sourceParts: [
        {
          id: "part-2",
          storagePath: "sources/source-1/part-2.pdf",
        },
      ],
      projectParts: [
        {
          id: "part-1",
          sourceId: SOURCE_ID,
          filePath: "sources/source-1/part-1.pdf",
        },
      ],
    });
    hoisted.getAdminDb.mockReturnValue(createAdminDb(state));

    const deleteFile = vi
      .fn()
      .mockRejectedValue({
        code: "storage/object-not-found",
        message: "404 No such object",
      });
    const file = vi.fn().mockReturnValue({ delete: deleteFile });
    const bucket = vi.fn().mockReturnValue({ file });
    hoisted.getAdminStorage.mockReturnValue({ bucket });

    const response = await DELETE(makeRequest(), makeContext());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(state.bulkCommitSizes).toEqual([2]);
    expect(state.deletedPaths).toEqual(
      expect.arrayContaining([
        `${SOURCE_PATH}/parts/part-2`,
        `${PROJECT_PATH}/parts/part-1`,
        SOURCE_PATH,
      ]),
    );
    expect(file).toHaveBeenCalledTimes(3);
    expect(file).toHaveBeenCalledWith("sources/source-1/original.pdf");
    expect(file).toHaveBeenCalledWith("sources/source-1/part-2.pdf");
    expect(file).toHaveBeenCalledWith("sources/source-1/part-1.pdf");
    expect(state.sourceDeleted).toBe(true);
  });

  it("returns ok for an already-deleted source", async () => {
    const state = makeState();
    hoisted.getAdminDb.mockReturnValue(createAdminDb(state));

    const response = await DELETE(makeRequest(), makeContext());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(state.bulkCommitSizes).toEqual([]);
    expect(state.sourceDeleted).toBe(true);
  });

  it("retries transient write failures and still removes the source", async () => {
    const state = makeState({
      sourceData: { type: "pdf", status: "ready", chunkCount: 2 },
      chunks: makeChunks(2),
      failures: new Map([
        [`${PROJECT_PATH}/chunks/chunk-0`, { code: 14, remaining: 2 }],
      ]),
    });
    hoisted.getAdminDb.mockReturnValue(createAdminDb(state));

    const response = await DELETE(makeRequest(), makeContext());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(state.attempts[`${PROJECT_PATH}/chunks/chunk-0`]).toBe(3);
    expect(state.sourceDeleted).toBe(true);
  });

  it("stops after five transient attempts and keeps the source so Remove can be retried", async () => {
    const state = makeState({
      sourceData: { type: "pdf", status: "ready", chunkCount: 2 },
      chunks: makeChunks(2),
      failures: new Map([
        [`${PROJECT_PATH}/chunks/chunk-0`, { code: 14, remaining: 99 }],
      ]),
    });
    hoisted.getAdminDb.mockReturnValue(createAdminDb(state));
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    const response = await DELETE(makeRequest(), makeContext());

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      code: "SOURCE_DELETE_INCOMPLETE",
      error:
        "The source could not be removed completely. Some items were already deleted. Click Remove again to finish.",
      retryable: true,
    });
    expect(state.attempts[`${PROJECT_PATH}/chunks/chunk-0`]).toBe(5);
    expect(state.sourceDeleted).toBe(false);
    expect(consoleError).toHaveBeenCalledWith(
      "[sources] delete incomplete",
      expect.objectContaining({ sourceId: SOURCE_ID, stage: "chunks" }),
    );
  });

  it("does not retry permanent INVALID_ARGUMENT failures and reports them as JSON", async () => {
    const state = makeState({
      sourceData: { type: "pdf", status: "failed", chunkCount: 0 },
      chunks: makeChunks(4),
      failures: new Map([
        [`${PROJECT_PATH}/chunks/chunk-2`, { code: 3, remaining: 99 }],
      ]),
    });
    hoisted.getAdminDb.mockReturnValue(createAdminDb(state));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await DELETE(makeRequest(), makeContext());

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      code: "SOURCE_DELETE_INCOMPLETE",
      retryable: true,
    });
    expect(state.attempts[`${PROJECT_PATH}/chunks/chunk-2`]).toBe(1);
    expect(state.sourceDeleted).toBe(false);
  });
});
