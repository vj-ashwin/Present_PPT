import { beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  getAdminDb: vi.fn(),
  getAdminStorage: vi.fn(),
  requireUserId: vi.fn(),
}));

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
}));

import { DELETE } from "@/app/api/projects/[projectId]/sources/route";

type FirestoreState = {
  sourceData: Record<string, unknown> | null;
  chunks: Array<Record<string, unknown>>;
  sourceParts: Array<Record<string, unknown>>;
  projectParts: Array<Record<string, unknown>>;
  batchCommitCount: number;
  batchSizes: number[];
  selectMasks: Array<{ path: string; fields: string[] }>;
  deletedPaths: string[];
  sourceDeleted: boolean;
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

function createAdminDb(state: FirestoreState) {
  const batch = () => {
    const pending: string[] = [];
    return {
      delete(ref: { path: string }) {
        pending.push(ref.path);
      },
      async commit() {
        state.batchCommitCount += 1;
        state.batchSizes.push(pending.length);
        state.deletedPaths.push(...pending);
        pending.length = 0;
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
      return queryCollection(`${SOURCE_PATH}/parts`, state.sourceParts);
    },
  };

  const queryCollection = (
    basePath: string,
    rows: Array<Record<string, unknown>>,
  ) => {
    let matched = rows;
    let selectedFields: string[] | undefined;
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
      async get() {
        return { docs: makeDocs(basePath, matched, selectedFields) };
      },
    };
    return query;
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
        return queryCollection(`${PROJECT_PATH}/chunks`, state.chunks);
      }
      if (name === "parts") {
        return queryCollection(`${PROJECT_PATH}/parts`, state.projectParts);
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
    batch,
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
    batchCommitCount: 0,
    batchSizes: [],
    selectMasks: [],
    deletedPaths: [],
    sourceDeleted: false,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  hoisted.requireUserId.mockResolvedValue("user-1");
});

describe("DELETE /api/projects/[projectId]/sources", () => {
  it("deletes a failed multi-part source with zero chunks without empty batch commits", async () => {
    const state = makeState({
      sourceData: {
        type: "pdf",
        name: "Large textbook.pdf",
        status: "failed",
        totalParts: 5,
        partsCompleted: 2,
        chunkCount: 0,
        error: "Part 3 could not be processed.",
      },
    });
    hoisted.getAdminDb.mockReturnValue(createAdminDb(state));

    const response = await DELETE(makeRequest(), makeContext());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(state.batchCommitCount).toBe(0);
    expect(state.sourceDeleted).toBe(true);
    expect(state.deletedPaths).toEqual([SOURCE_PATH]);
    expect(hoisted.getAdminStorage).not.toHaveBeenCalled();
  });

  it("deletes more than 500 chunks through sequential 100-write batches without reading embeddings", async () => {
    const state = makeState({
      sourceData: { type: "pdf", status: "ready", chunkCount: 650 },
      chunks: Array.from({ length: 650 }, (_, index) => ({
        id: `chunk-${index}`,
        sourceId: SOURCE_ID,
        text: "large chunk payload",
        embedding: Array.from({ length: 768 }, () => index),
      })),
    });
    hoisted.getAdminDb.mockReturnValue(createAdminDb(state));

    const response = await DELETE(makeRequest(), makeContext());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(state.batchSizes).toEqual([100, 100, 100, 100, 100, 100, 50]);
    expect(state.batchSizes.every((size) => size <= 100)).toBe(true);
    expect(state.selectMasks).toContainEqual({
      path: `${PROJECT_PATH}/chunks`,
      fields: [],
    });
    expect(state.deletedPaths).toHaveLength(651);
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
    expect(state.batchCommitCount).toBe(2);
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
    expect(state.batchCommitCount).toBe(0);
    expect(state.sourceDeleted).toBe(true);
  });
});
