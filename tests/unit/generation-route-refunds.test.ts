import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

const hoisted = vi.hoisted(() => {
  const fn = () => vi.fn();
  return {
    getAdminDb: fn(),
    verifyIdToken: vi.fn(async () => ({ uid: "user-1", email_verified: false })),
    reserveQuota: fn(),
    refundQuota: fn(),
    generateOutline: fn(),
    generateSlideDeck: fn(),
    regenerateSlide: fn(),
    loadActiveOutline: fn(),
    loadIntakeAndGaps: fn(),
    getProjectEmbeddingProviders: fn(),
    getChunksBySourceIds: fn(),
    searchChunks: fn(),
    embedQueryForProviders: fn(),
    selectPassagesForCitations: fn(),
    detectGaps: fn(),
    generateMermaidDiagram: fn(),
    validateMermaidSyntax: vi.fn(() => ({ valid: true as const })),
    pickDiagramType: vi.fn(() => "flowchart"),
    toSchemaDiagram: vi.fn((diagram: unknown) => diagram),
    searchImages: vi.fn(async () => []),
    buildImageSearchQuery: vi.fn(() => "query"),
    enabledStockProviders: vi.fn(() => []),
    getStockAvailability: vi.fn(() => ({})),
    searchStockImages: vi.fn(async () => []),
  };
});

vi.mock("server-only", () => ({}));

vi.mock("firebase-admin/firestore", () => ({
  FieldValue: {
    serverTimestamp: () => "SERVER_TS",
    increment: (value: number) => ({ __increment: value }),
  },
}));

vi.mock("@/lib/firebase/admin", () => ({
  getAdminDb: hoisted.getAdminDb,
  getAdminAuth: () => ({ verifyIdToken: hoisted.verifyIdToken }),
}));

vi.mock("@/lib/auth/quota", () => ({
  reserveQuota: hoisted.reserveQuota,
  refundQuota: hoisted.refundQuota,
}));

vi.mock("@/lib/generation/outline", () => ({
  generateOutline: hoisted.generateOutline,
}));

vi.mock("@/lib/generation/slides", () => ({
  generateSlideDeck: hoisted.generateSlideDeck,
  regenerateSlide: hoisted.regenerateSlide,
  SLIDE_BATCH_SIZE: 4,
}));

vi.mock("@/lib/outline/store", async () => ({
  ...(await vi.importActual<typeof import("@/lib/outline/store")>(
    "@/lib/outline/store",
  )),
  loadActiveOutline: hoisted.loadActiveOutline,
}));

vi.mock("@/lib/outline/route-helpers", () => ({
  loadIntakeAndGaps: hoisted.loadIntakeAndGaps,
}));

vi.mock("@/lib/retrieval/vector", () => ({
  getProjectEmbeddingProviders: hoisted.getProjectEmbeddingProviders,
  getChunksForCitations: hoisted.getChunksBySourceIds,
  searchChunks: hoisted.searchChunks,
}));

vi.mock("@/lib/retrieval/citations", () => ({
  selectPassagesForCitations: hoisted.selectPassagesForCitations,
}));

vi.mock("@/lib/retrieval/embedding", () => ({
  embedQueryForProviders: hoisted.embedQueryForProviders,
}));

vi.mock("@/lib/generation/gap-detector", () => ({
  detectGaps: hoisted.detectGaps,
}));

vi.mock("@/lib/visuals/mermaid", () => ({
  generateMermaidDiagram: hoisted.generateMermaidDiagram,
  validateMermaidSyntax: hoisted.validateMermaidSyntax,
  pickDiagramType: hoisted.pickDiagramType,
  toSchemaDiagram: hoisted.toSchemaDiagram,
}));

vi.mock("@/lib/visuals/wikimedia", () => ({
  searchImages: hoisted.searchImages,
  buildImageSearchQuery: hoisted.buildImageSearchQuery,
}));

vi.mock("@/lib/visuals/stock", () => ({
  enabledStockProviders: hoisted.enabledStockProviders,
  getStockAvailability: hoisted.getStockAvailability,
  searchStockImages: hoisted.searchStockImages,
}));

import {
  POST as outlinePost,
  PUT as outlinePut,
} from "@/app/api/projects/[projectId]/outline/route";
import {
  POST as slidesPost,
  PUT as slidesPut,
} from "@/app/api/projects/[projectId]/slides/route";
import { PUT as intakePut } from "@/app/api/projects/[projectId]/intake/route";
import { POST as visualsPost } from "@/app/api/projects/[projectId]/visuals/route";
import {
  InvalidProviderKeyError,
  PROVIDERS_BUSY_CODE,
  PROVIDERS_BUSY_MESSAGE,
  ProvidersUnavailableError,
} from "@/lib/generation/errors";
import { FREE_LIMIT_ZERO_MESSAGE } from "@/config/limit-copy";

function freeLimitZero(action: string) {
  return Object.assign(new Error(FREE_LIMIT_ZERO_MESSAGE), {
    code: "FREE_LIMIT_ZERO",
    action,
  });
}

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
    async set(data: DocData) {
      const existing = docs.get(path) ?? {};
      const next = { ...existing, ...data };
      docs.set(path, next);
      writes.push({ path, data });
    },
    async delete() {
      docs.delete(path);
    },
  });

  const makeCollection = (base: string): Record<string, unknown> => ({
    doc(id?: string) {
      return makeDoc(`${base}/${id ?? "auto-id"}`);
    },
    orderBy() {
      return {
        limit() {
          return {
            select() {
              return this;
            },
            async get() {
              return { docs: [] };
            },
          };
        },
      };
    },
  });

  const db = {
    collection(name: string) {
      return makeCollection(name);
    },
    batch() {
      return {
        set(ref: { path: string }, data: DocData) {
          writes.push({ path: ref.path, data });
        },
        async commit() {},
      };
    },
  };

  return { db, docs, writes };
}

const PROJECT_PATH = "users/user-1/projects/proj-1";
const INTAKE = { context: { subject: "Physics", durationMinutes: 50 } };
const OUTLINE = {
  title: "Kinematics",
  learningObjectives: ["Describe motion"],
  slides: [
    {
      id: "slide-1",
      order: 0,
      title: "Introduction",
      layoutType: "Definition",
      keyPoints: ["Point one"],
      sourceCitations: [],
      estimatedMinutes: 3,
    },
  ],
};
const DECK = {
  deckId: "deck-1",
  outlineId: "outline-1",
  title: "Kinematics Deck",
  slides: [
    {
      id: "slide-1",
      order: 0,
      layout: "Title",
      title: "Welcome",
      bullets: [],
      citations: [],
      estimatedMinutes: 3,
    },
  ],
};

const context = { params: Promise.resolve({ projectId: "proj-1" }) };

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

describe("generation route credit refunds", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.reserveQuota.mockResolvedValue({ status: "reserved", usage: {} });
    hoisted.refundQuota.mockResolvedValue(undefined);
    hoisted.verifyIdToken.mockResolvedValue({
      uid: "user-1",
      email_verified: false,
    });
    hoisted.loadActiveOutline.mockResolvedValue({
      id: "outline-1",
      data: OUTLINE,
      raw: { ...OUTLINE, approved: true },
    });
    hoisted.loadIntakeAndGaps.mockResolvedValue({
      intake: INTAKE,
      gapAnswers: [],
    });
    hoisted.getProjectEmbeddingProviders.mockResolvedValue(["gemini"]);
    hoisted.embedQueryForProviders.mockResolvedValue({ gemini: [0.1, 0.2] });
    hoisted.searchChunks.mockResolvedValue([{ text: "source passage" }]);
    hoisted.getChunksBySourceIds.mockResolvedValue([]);
    hoisted.selectPassagesForCitations.mockReturnValue([]);
    hoisted.validateMermaidSyntax.mockReturnValue({ valid: true });
  });

  it("outline POST refunds the reserved outline credit when providers are busy", async () => {
    const { db } = createFakeDb({
      [PROJECT_PATH]: {},
      [`${PROJECT_PATH}/intake/answers`]: INTAKE,
    });
    hoisted.getAdminDb.mockReturnValue(db);
    hoisted.generateOutline.mockRejectedValue(new ProvidersUnavailableError(60));

    const response = await outlinePost(
      jsonRequest("http://localhost/api/projects/proj-1/outline", "POST", {}),
      context,
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      code: PROVIDERS_BUSY_CODE,
      message: PROVIDERS_BUSY_MESSAGE,
      retryAfterSeconds: 60,
    });
    expect(hoisted.reserveQuota).toHaveBeenCalledTimes(1);
    expect(hoisted.reserveQuota).toHaveBeenCalledWith(
      "user-1",
      expect.anything(),
      "outline",
    );
    expect(hoisted.refundQuota).toHaveBeenCalledTimes(1);
    expect(hoisted.refundQuota).toHaveBeenCalledWith("user-1", "outline");
    expect(hoisted.generateOutline).toHaveBeenCalledWith(
      expect.objectContaining({
        uid: "user-1",
        projectId: "proj-1",
        requestId: expect.any(String),
        deadlineAt: expect.any(Number),
      }),
    );
  });

  it("outline POST refunds the reserved outline credit on a thrown timeout", async () => {
    const { db } = createFakeDb({
      [PROJECT_PATH]: {},
      [`${PROJECT_PATH}/intake/answers`]: INTAKE,
    });
    hoisted.getAdminDb.mockReturnValue(db);
    hoisted.generateOutline.mockRejectedValue(
      new Error("Provider request timed out after 45 seconds."),
    );

    const response = await outlinePost(
      jsonRequest("http://localhost/api/projects/proj-1/outline", "POST", {}),
      context,
    );

    expect(response.status).toBe(500);
    expect(hoisted.refundQuota).toHaveBeenCalledWith("user-1", "outline");
  });

  it("outline POST returns the invalid-key message and refunds the outline credit", async () => {
    const { db } = createFakeDb({
      [PROJECT_PATH]: {},
      [`${PROJECT_PATH}/intake/answers`]: INTAKE,
    });
    hoisted.getAdminDb.mockReturnValue(db);
    hoisted.generateOutline.mockRejectedValue(
      new InvalidProviderKeyError("Gemini"),
    );

    const response = await outlinePost(
      jsonRequest("http://localhost/api/projects/proj-1/outline", "POST", {}),
      context,
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      code: "INVALID_API_KEY",
      error:
        "Your API key was rejected by Gemini. Update or remove it in Settings and try again.",
    });
    expect(hoisted.refundQuota).toHaveBeenCalledWith("user-1", "outline");
  });

  it("outline POST does not refund a bypassed reservation", async () => {
    const { db } = createFakeDb({
      [PROJECT_PATH]: {},
      [`${PROJECT_PATH}/intake/answers`]: INTAKE,
    });
    hoisted.getAdminDb.mockReturnValue(db);
    hoisted.reserveQuota.mockResolvedValue({ status: "bypassed", usage: {} });
    hoisted.generateOutline.mockRejectedValue(
      new Error("The model returned invalid JSON."),
    );

    const response = await outlinePost(
      jsonRequest("http://localhost/api/projects/proj-1/outline", "POST", {}),
      context,
    );

    expect(response.status).toBe(500);
    expect(hoisted.refundQuota).not.toHaveBeenCalled();
  });

  it("outline POST strips undefined optional fields before persisting to Firestore", async () => {
    const { db, writes } = createFakeDb({
      [PROJECT_PATH]: {},
      [`${PROJECT_PATH}/intake/answers`]: INTAKE,
    });
    hoisted.getAdminDb.mockReturnValue(db);
    hoisted.generateOutline.mockResolvedValue({
      title: "Kinematics",
      learningObjectives: ["Describe motion"],
      slides: [
        {
          id: "slide-1",
          order: 0,
          title: "Introduction",
          layoutType: "Definition",
          keyPoints: ["Point one"],
          notes: undefined,
          suggestedVisual: undefined,
          sourceCitations: [],
          estimatedMinutes: 3,
        },
      ],
    });

    const response = await outlinePost(
      jsonRequest("http://localhost/api/projects/proj-1/outline", "POST", {}),
      context,
    );

    expect(response.status).toBe(201);
    const outlineWrites = writes.filter((write) =>
      write.path.includes("/outlines/"),
    );
    expect(outlineWrites).toHaveLength(2);
    for (const write of outlineWrites) {
      const slides = write.data.slides as Array<Record<string, unknown>>;
      expect(Object.hasOwn(slides[0], "notes")).toBe(false);
      expect(Object.hasOwn(slides[0], "suggestedVisual")).toBe(false);
    }
  });

  it("outline PUT regenerate refunds the reserved outline credit on failure", async () => {
    const { db } = createFakeDb({
      [PROJECT_PATH]: {},
      [`${PROJECT_PATH}/intake/answers`]: INTAKE,
    });
    hoisted.getAdminDb.mockReturnValue(db);
    hoisted.generateOutline.mockRejectedValue(
      new Error("Provider request timed out after 90 seconds."),
    );

    const response = await outlinePut(
      jsonRequest("http://localhost/api/projects/proj-1/outline", "PUT", {
        action: "regenerate",
      }),
      context,
    );

    expect(response.status).toBe(500);
    expect(hoisted.refundQuota).toHaveBeenCalledWith("user-1", "outline");
  });

  it("slides POST refunds the reserved PPT credit when providers are busy", async () => {
    const { db } = createFakeDb({ [PROJECT_PATH]: {} });
    hoisted.getAdminDb.mockReturnValue(db);
    hoisted.generateSlideDeck.mockRejectedValue(
      new ProvidersUnavailableError(60),
    );

    const response = await slidesPost(
      jsonRequest("http://localhost/api/projects/proj-1/slides", "POST", {}),
      context,
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      code: PROVIDERS_BUSY_CODE,
      message: PROVIDERS_BUSY_MESSAGE,
      retryAfterSeconds: 60,
    });
    expect(hoisted.reserveQuota).toHaveBeenCalledTimes(1);
    expect(hoisted.refundQuota).toHaveBeenCalledTimes(1);
    expect(hoisted.refundQuota).toHaveBeenCalledWith("user-1", "ppt");
    expect(hoisted.generateSlideDeck).toHaveBeenCalledWith(
      expect.objectContaining({
        uid: "user-1",
        projectId: "proj-1",
        requestId: expect.any(String),
        deadlineAt: expect.any(Number),
      }),
    );
  });

  it("slides PUT regenerate refunds the reserved regeneration credit on timeout", async () => {
    const { db } = createFakeDb({
      [PROJECT_PATH]: {},
      [`${PROJECT_PATH}/decks/active`]: DECK,
    });
    hoisted.getAdminDb.mockReturnValue(db);
    hoisted.regenerateSlide.mockRejectedValue(
      new Error("Provider request timed out after 45 seconds."),
    );

    const response = await slidesPut(
      jsonRequest("http://localhost/api/projects/proj-1/slides", "PUT", {
        action: "regenerate-slide",
        slideId: "slide-1",
        instruction: "Simplify the wording",
      }),
      context,
    );

    expect(response.status).toBe(500);
    expect(hoisted.reserveQuota).toHaveBeenCalledWith(
      "user-1",
      expect.anything(),
      "regen",
    );
    expect(hoisted.refundQuota).toHaveBeenCalledWith("user-1", "regen");
    expect(hoisted.regenerateSlide).toHaveBeenCalledWith(
      expect.objectContaining({
        uid: "user-1",
        projectId: "proj-1",
        slideId: "slide-1",
        requestId: expect.any(String),
        deadlineAt: expect.any(Number),
      }),
    );
  });

  it("intake detect-gaps refunds the reserved AI-call credit when providers are busy", async () => {
    const { db } = createFakeDb({ [PROJECT_PATH]: {} });
    hoisted.getAdminDb.mockReturnValue(db);
    hoisted.detectGaps.mockRejectedValue(new ProvidersUnavailableError(60));

    const response = await intakePut(
      jsonRequest("http://localhost/api/projects/proj-1/intake", "PUT", {
        action: "detect-gaps",
        topic: "Kinematics",
      }),
      context,
    );

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      code: PROVIDERS_BUSY_CODE,
      message: PROVIDERS_BUSY_MESSAGE,
      retryAfterSeconds: 60,
    });
    expect(hoisted.reserveQuota).toHaveBeenCalledTimes(1);
    expect(hoisted.reserveQuota).toHaveBeenCalledWith(
      "user-1",
      expect.anything(),
      "aiCall",
    );
    expect(hoisted.refundQuota).toHaveBeenCalledTimes(1);
    expect(hoisted.refundQuota).toHaveBeenCalledWith("user-1", "aiCall");
    expect(hoisted.detectGaps).toHaveBeenCalledWith(
      "Kinematics",
      expect.any(Array),
      "user-1",
      expect.objectContaining({
        requestId: expect.any(String),
        deadlineAt: expect.any(Number),
      }),
    );
  });

  it("intake detect-gaps refunds the reserved AI-call credit on a thrown timeout", async () => {
    const { db } = createFakeDb({ [PROJECT_PATH]: {} });
    hoisted.getAdminDb.mockReturnValue(db);
    hoisted.detectGaps.mockRejectedValue(
      new Error("Provider request timed out after 45 seconds."),
    );

    const response = await intakePut(
      jsonRequest("http://localhost/api/projects/proj-1/intake", "PUT", {
        action: "detect-gaps",
        topic: "Kinematics",
      }),
      context,
    );

    expect(response.status).toBe(502);
    expect(hoisted.refundQuota).toHaveBeenCalledWith("user-1", "aiCall");
  });

  it("visuals generate-mermaid refunds the reserved AI-call credit when providers are busy", async () => {
    const { db } = createFakeDb({
      [PROJECT_PATH]: {},
      [`${PROJECT_PATH}/outlines/active`]: OUTLINE,
    });
    hoisted.getAdminDb.mockReturnValue(db);
    hoisted.generateMermaidDiagram.mockRejectedValue(
      new ProvidersUnavailableError(60),
    );

    const response = await visualsPost(
      jsonRequest("http://localhost/api/projects/proj-1/visuals", "POST", {
        action: "generate-mermaid",
        slideId: "slide-1",
      }),
      context,
    );

    expect(response.status).toBe(503);
    expect(hoisted.reserveQuota).toHaveBeenCalledWith(
      "user-1",
      expect.anything(),
      "aiCall",
    );
    expect(hoisted.refundQuota).toHaveBeenCalledWith("user-1", "aiCall");
    expect(hoisted.generateMermaidDiagram).toHaveBeenCalledWith(
      expect.objectContaining({ id: "slide-1" }),
      undefined,
      expect.objectContaining({
        uid: "user-1",
        requestId: expect.any(String),
        deadlineAt: expect.any(Number),
      }),
    );
  });

  it("visuals manual mermaid editing does not reserve or refund credit", async () => {
    const { db } = createFakeDb({
      [PROJECT_PATH]: {},
      [`${PROJECT_PATH}/outlines/active`]: OUTLINE,
    });
    hoisted.getAdminDb.mockReturnValue(db);

    const response = await visualsPost(
      jsonRequest("http://localhost/api/projects/proj-1/visuals", "POST", {
        action: "generate-mermaid",
        slideId: "slide-1",
        mermaidCode: "flowchart TD\nA-->B",
        mermaidType: "flowchart",
      }),
      context,
    );

    expect(response.status).toBe(200);
    expect(hoisted.reserveQuota).not.toHaveBeenCalled();
    expect(hoisted.refundQuota).not.toHaveBeenCalled();
    expect(hoisted.generateMermaidDiagram).not.toHaveBeenCalled();
  });

  it("blocks outline generation at zero limit before any provider call", async () => {
    const { db } = createFakeDb({
      [PROJECT_PATH]: {},
      [`${PROJECT_PATH}/intake/answers`]: INTAKE,
    });
    hoisted.getAdminDb.mockReturnValue(db);
    hoisted.reserveQuota.mockRejectedValue(freeLimitZero("outline"));

    const response = await outlinePost(
      jsonRequest("http://localhost/api/projects/proj-1/outline", "POST", {}),
      context,
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      code: "FREE_LIMIT_ZERO",
      error: FREE_LIMIT_ZERO_MESSAGE,
      action: "outline",
    });
    expect(hoisted.generateOutline).not.toHaveBeenCalled();
    expect(hoisted.embedQueryForProviders).not.toHaveBeenCalled();
    expect(hoisted.refundQuota).not.toHaveBeenCalled();
  });

  it("blocks outline regeneration at zero limit before any provider call", async () => {
    const { db } = createFakeDb({
      [PROJECT_PATH]: {},
      [`${PROJECT_PATH}/intake/answers`]: INTAKE,
    });
    hoisted.getAdminDb.mockReturnValue(db);
    hoisted.reserveQuota.mockRejectedValue(freeLimitZero("outline"));

    const response = await outlinePut(
      jsonRequest("http://localhost/api/projects/proj-1/outline", "PUT", {
        action: "regenerate",
      }),
      context,
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      code: "FREE_LIMIT_ZERO",
      error: FREE_LIMIT_ZERO_MESSAGE,
    });
    expect(hoisted.generateOutline).not.toHaveBeenCalled();
    expect(hoisted.refundQuota).not.toHaveBeenCalled();
  });

  it("blocks slide generation at zero limit before any provider or embedding call", async () => {
    const { db } = createFakeDb({ [PROJECT_PATH]: {} });
    hoisted.getAdminDb.mockReturnValue(db);
    hoisted.reserveQuota.mockRejectedValue(freeLimitZero("ppt"));

    const response = await slidesPost(
      jsonRequest("http://localhost/api/projects/proj-1/slides", "POST", {}),
      context,
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      code: "FREE_LIMIT_ZERO",
      error: FREE_LIMIT_ZERO_MESSAGE,
      action: "ppt",
    });
    expect(hoisted.generateSlideDeck).not.toHaveBeenCalled();
    expect(hoisted.embedQueryForProviders).not.toHaveBeenCalled();
    expect(hoisted.refundQuota).not.toHaveBeenCalled();
  });

  it("blocks slide regeneration at zero limit before any provider or embedding call", async () => {
    const { db } = createFakeDb({
      [PROJECT_PATH]: {},
      [`${PROJECT_PATH}/decks/active`]: DECK,
    });
    hoisted.getAdminDb.mockReturnValue(db);
    hoisted.reserveQuota.mockRejectedValue(freeLimitZero("regen"));

    const response = await slidesPut(
      jsonRequest("http://localhost/api/projects/proj-1/slides", "PUT", {
        action: "regenerate-slide",
        slideId: "slide-1",
        instruction: "Simplify the wording",
      }),
      context,
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      code: "FREE_LIMIT_ZERO",
      error: FREE_LIMIT_ZERO_MESSAGE,
    });
    expect(hoisted.regenerateSlide).not.toHaveBeenCalled();
    expect(hoisted.embedQueryForProviders).not.toHaveBeenCalled();
    expect(hoisted.refundQuota).not.toHaveBeenCalled();
  });

  it("blocks detect-gaps at zero limit before embedding, retrieval, or provider calls", async () => {
    const { db } = createFakeDb({ [PROJECT_PATH]: {} });
    hoisted.getAdminDb.mockReturnValue(db);
    hoisted.reserveQuota.mockRejectedValue(freeLimitZero("aiCall"));

    const response = await intakePut(
      jsonRequest("http://localhost/api/projects/proj-1/intake", "PUT", {
        action: "detect-gaps",
        topic: "Kinematics",
      }),
      context,
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      code: "FREE_LIMIT_ZERO",
      error: FREE_LIMIT_ZERO_MESSAGE,
      action: "aiCall",
    });
    expect(hoisted.reserveQuota).toHaveBeenCalledWith(
      "user-1",
      expect.anything(),
      "aiCall",
    );
    expect(hoisted.getProjectEmbeddingProviders).not.toHaveBeenCalled();
    expect(hoisted.embedQueryForProviders).not.toHaveBeenCalled();
    expect(hoisted.searchChunks).not.toHaveBeenCalled();
    expect(hoisted.detectGaps).not.toHaveBeenCalled();
    expect(hoisted.refundQuota).not.toHaveBeenCalled();
  });

  it("blocks AI diagram generation at zero limit before any provider call", async () => {
    const { db } = createFakeDb({
      [PROJECT_PATH]: {},
      [`${PROJECT_PATH}/outlines/active`]: OUTLINE,
    });
    hoisted.getAdminDb.mockReturnValue(db);
    hoisted.reserveQuota.mockRejectedValue(freeLimitZero("aiCall"));

    const response = await visualsPost(
      jsonRequest("http://localhost/api/projects/proj-1/visuals", "POST", {
        action: "generate-mermaid",
        slideId: "slide-1",
      }),
      context,
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      code: "FREE_LIMIT_ZERO",
      error: FREE_LIMIT_ZERO_MESSAGE,
      action: "aiCall",
    });
    expect(hoisted.generateMermaidDiagram).not.toHaveBeenCalled();
    expect(hoisted.refundQuota).not.toHaveBeenCalled();
  });
});
