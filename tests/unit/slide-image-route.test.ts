import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import sharp from "sharp";

const hoisted = vi.hoisted(() => ({
  getAdminDb: vi.fn(),
  verifyIdToken: vi.fn(async () => ({ uid: "user-1", email_verified: false })),
  saveImage: vi.fn(async () => undefined),
  deleteImage: vi.fn(async () => undefined),
}));

vi.mock("server-only", () => ({}));
vi.mock("firebase-admin/firestore", () => ({
  FieldValue: {
    serverTimestamp: () => "SERVER_TS",
    increment: (value: number) => ({ __inc: value }),
  },
}));
vi.mock("@/lib/firebase/admin", () => ({
  getAdminDb: hoisted.getAdminDb,
  getAdminAuth: () => ({ verifyIdToken: hoisted.verifyIdToken }),
  getAdminStorage: vi.fn(),
}));
vi.mock("@/lib/images/slide-image-storage", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/images/slide-image-storage")
  >("@/lib/images/slide-image-storage");
  return {
    ...actual,
    saveImage: hoisted.saveImage,
    deleteImage: hoisted.deleteImage,
    withDisplayUrl: async (_projectId: string, image: object) => ({
      ...image,
      displayUrl: "https://signed.example/url",
    }),
  };
});

import {
  DELETE,
  POST,
} from "@/app/api/projects/[projectId]/slides/[slideId]/image/route";

type Doc = Record<string, unknown>;

function createDb(initial: Record<string, Doc>) {
  const docs = new Map(Object.entries(initial));

  const merge = (path: string, data: Doc) => {
    const next = { ...(docs.get(path) ?? {}) };
    for (const [key, value] of Object.entries(data)) {
      if (value && typeof value === "object" && "__inc" in value) {
        next[key] = (Number(next[key] ?? 0) || 0) + (value as { __inc: number }).__inc;
      } else {
        next[key] = value;
      }
    }
    docs.set(path, next);
  };

  const makeDoc = (path: string): Record<string, unknown> => ({
    path,
    id: path.slice(path.lastIndexOf("/") + 1),
    collection: (name: string) => makeCollection(`${path}/${name}`),
    get: async () => ({ exists: docs.has(path), data: () => docs.get(path) }),
    set: async (data: Doc) => merge(path, data),
    update: async (data: Doc) => merge(path, data),
  });
  const makeCollection = (base: string) => ({
    doc: (id = "auto") => makeDoc(`${base}/${id}`),
  });

  const db = {
    collection: (name: string) => makeCollection(name),
    batch: () => {
      const ops: Array<() => void> = [];
      return {
        set: (ref: { path: string }, data: Doc) => ops.push(() => merge(ref.path, data)),
        commit: async () => ops.forEach((op) => op()),
      };
    },
    runTransaction: async (
      cb: (t: {
        get: (ref: { get: () => Promise<unknown> }) => Promise<unknown>;
        set: (ref: { path: string }, data: Doc) => void;
      }) => Promise<unknown>,
    ) =>
      cb({
        get: (ref) => ref.get(),
        set: (ref, data) => merge(ref.path, data),
      }),
  };
  return { db, docs };
}

const PROJECT = "users/user-1/projects/proj-1";
const deckDoc = (extra: Doc = {}): Doc => ({
  versionId: "active",
  slides: [
    {
      id: "slide-1",
      order: 0,
      layout: "Definition",
      title: "Slide",
      bullets: ["x"],
      mermaidCode: "flowchart TD\n A-->B",
      image: { url: "https://e.com/a.png" },
      ...extra,
    },
  ],
});
const context = (slideId = "slide-1", projectId = "proj-1") => ({
  params: Promise.resolve({ projectId, slideId }),
});

async function png(width = 40, height = 20) {
  return sharp({
    create: { width, height, channels: 3, background: "#336699" },
  })
    .png()
    .toBuffer();
}

function uploadRequest(bytes: Buffer, name = "a.png", type = "image/png") {
  const form = new FormData();
  form.set("file", new File([new Uint8Array(bytes)], name, { type }));
  form.set("source", "paste");
  return new Request("http://localhost/x", {
    method: "POST",
    headers: { authorization: "Bearer t" },
    body: form,
  }) as unknown as NextRequest;
}

describe("slide image route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.verifyIdToken.mockResolvedValue({ uid: "user-1", email_verified: false });
  });

  it("stores a valid upload under the project path and updates the slide", async () => {
    const { db, docs } = createDb({
      [PROJECT]: {},
      [`${PROJECT}/decks/active`]: deckDoc(),
    });
    hoisted.getAdminDb.mockReturnValue(db);

    const response = await POST(uploadRequest(await png()), context());
    expect(response.status).toBe(201);
    const { slide } = await response.json();

    expect(slide.storedImage.storagePath).toMatch(
      /^projects\/proj-1\/slides\/slide-1\/[0-9a-f-]{36}\.png$/,
    );
    expect(slide.storedImage).toMatchObject({
      source: "paste",
      contentType: "image/png",
      width: 40,
      height: 20,
    });
    expect(slide.visualPreference).toBe("image");
    // Diagram data is kept, the remote image is replaced.
    expect(slide.mermaidCode).toContain("flowchart");
    expect(slide.image).toBeUndefined();
    expect(hoisted.saveImage).toHaveBeenCalledWith(
      slide.storedImage.storagePath,
      expect.any(Buffer),
      "image/png",
    );

    const saved = docs.get(`${PROJECT}/decks/active`) as { slides: Doc[] };
    expect(JSON.stringify(saved.slides[0])).not.toContain("signed.example");
    expect((docs.get(PROJECT) as Doc).imageStorageBytes).toBeGreaterThan(0);
  });

  it("rejects non-owners without touching storage", async () => {
    const { db } = createDb({});
    hoisted.getAdminDb.mockReturnValue(db);
    hoisted.verifyIdToken.mockResolvedValue({ uid: "intruder", email_verified: false });

    const response = await POST(uploadRequest(await png()), context());
    expect(response.status).toBe(404);
    expect(hoisted.saveImage).not.toHaveBeenCalled();
  });

  it("rejects SVG and fake MIME types by magic bytes", async () => {
    const { db } = createDb({ [PROJECT]: {}, [`${PROJECT}/decks/active`]: deckDoc() });
    hoisted.getAdminDb.mockReturnValue(db);

    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');
    expect((await POST(uploadRequest(svg, "a.svg", "image/svg+xml"), context())).status).toBe(415);
    expect((await POST(uploadRequest(svg, "a.png", "image/png"), context())).status).toBe(415);
    expect(
      (await POST(uploadRequest(Buffer.from("<html></html>"), "a.png", "image/png"), context())).status,
    ).toBe(415);
    expect(hoisted.saveImage).not.toHaveBeenCalled();
  });

  it("rejects files over the size cap", async () => {
    const { db } = createDb({ [PROJECT]: {}, [`${PROJECT}/decks/active`]: deckDoc() });
    hoisted.getAdminDb.mockReturnValue(db);
    const big = Buffer.alloc(4 * 1024 * 1024 + 10, 1);
    expect((await POST(uploadRequest(big), context())).status).toBe(413);
    expect(hoisted.saveImage).not.toHaveBeenCalled();
  });

  it("enforces the per-project storage cap", async () => {
    const { db } = createDb({
      [PROJECT]: { imageStorageBytes: 1e12 },
      [`${PROJECT}/decks/active`]: deckDoc(),
    });
    hoisted.getAdminDb.mockReturnValue(db);
    expect((await POST(uploadRequest(await png()), context())).status).toBe(413);
    expect(hoisted.saveImage).not.toHaveBeenCalled();
  });

  it("returns 404 for an unknown slide", async () => {
    const { db } = createDb({ [PROJECT]: {}, [`${PROJECT}/decks/active`]: deckDoc() });
    hoisted.getAdminDb.mockReturnValue(db);
    expect((await POST(uploadRequest(await png()), context("missing"))).status).toBe(404);
  });

  it("blocks private URLs on external import", async () => {
    const { db } = createDb({ [PROJECT]: {}, [`${PROJECT}/decks/active`]: deckDoc() });
    hoisted.getAdminDb.mockReturnValue(db);
    const request = new Request("http://localhost/x", {
      method: "POST",
      headers: { authorization: "Bearer t", "content-type": "application/json" },
      body: JSON.stringify({ action: "import-external", url: "http://169.254.169.254/latest" }),
    }) as unknown as NextRequest;
    const response = await POST(request, context());
    expect(response.status).toBe(400);
    expect(hoisted.saveImage).not.toHaveBeenCalled();
  });

  it("DELETE removes the stored object and the slide reference", async () => {
    const stored = {
      storagePath: "projects/proj-1/slides/slide-1/abc.png",
      contentType: "image/png",
      width: 4,
      height: 4,
      bytes: 100,
      alt: "",
      source: "upload",
    };
    const { db, docs } = createDb({
      [PROJECT]: { imageStorageBytes: 100 },
      [`${PROJECT}/decks/active`]: deckDoc({ storedImage: stored, visualPreference: "image" }),
    });
    hoisted.getAdminDb.mockReturnValue(db);

    const response = await DELETE(
      new Request("http://localhost/x", {
        method: "DELETE",
        headers: { authorization: "Bearer t" },
      }) as unknown as NextRequest,
      context(),
    );
    expect(response.status).toBe(200);
    expect(hoisted.deleteImage).toHaveBeenCalledWith(stored.storagePath);
    const saved = docs.get(`${PROJECT}/decks/active`) as { slides: Doc[] };
    expect(saved.slides[0].storedImage).toBeUndefined();
    expect((docs.get(PROJECT) as Doc).imageStorageBytes).toBe(0);
  });

  it("ignores a path outside the project when deleting", async () => {
    const { db } = createDb({
      [PROJECT]: {},
      [`${PROJECT}/decks/active`]: deckDoc({
        storedImage: {
          storagePath: "projects/other/slides/s/abc.png",
          contentType: "image/png",
          width: 4,
          height: 4,
          bytes: 1,
          alt: "",
          source: "upload",
        },
      }),
    });
    hoisted.getAdminDb.mockReturnValue(db);
    await DELETE(
      new Request("http://localhost/x", {
        method: "DELETE",
        headers: { authorization: "Bearer t" },
      }) as unknown as NextRequest,
      context(),
    );
    expect(hoisted.deleteImage).not.toHaveBeenCalled();
  });
});
