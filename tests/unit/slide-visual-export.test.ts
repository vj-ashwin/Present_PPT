import { describe, expect, it, vi } from "vitest";
import JSZip from "jszip";
import sharp from "sharp";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminStorage: vi.fn() }));

import { resolveSlideVisual } from "@/lib/visuals/resolve-slide-visual";
import { buildPptxBuffer } from "@/lib/export/pptx";
import { loadSlideImages } from "@/lib/export/load-slide-images";
import type { SlideDeck } from "@/lib/validation/slide-schema";
import type { SlideTheme } from "@/lib/validation/theme-schema";

function resolveTheme(): SlideTheme {
  return {
    id: "academic-classic",
    name: "Academic Classic",
    source: "builtin",
    background: "#fbf8f1",
    surface: "#f2ebdd",
    primary: "#1f3a5f",
    accent: "#a67c2e",
    text: "#1f2937",
    muted: "#5f6672",
    headingFont: "Georgia, serif",
    bodyFont: "Segoe UI, sans-serif",
    headerStyle: "bar",
  };
}

const remoteImage = {
  url: "https://example.com/a.png",
  thumbnailUrl: "https://example.com/t.png",
  title: "Remote",
  attribution: "Someone",
  license: "External image (verify reuse rights)",
};

const stored = {
  storagePath: "projects/p1/slides/s1/abc.png",
  contentType: "image/png" as const,
  width: 400,
  height: 100,
  bytes: 10,
  alt: "Wide banner",
  source: "upload" as const,
};

const base = { title: "Slide", mermaidCode: "flowchart TD\n A-->B" };

describe("resolveSlideVisual", () => {
  it("prefers a chosen image over the diagram and keeps the diagram", () => {
    const slide = { ...base, storedImage: stored };
    expect(resolveSlideVisual(slide).kind).toBe("image");
    expect(resolveSlideVisual({ ...slide, visualPreference: "diagram" }).kind).toBe("diagram");
    expect(resolveSlideVisual({ ...slide, visualPreference: "image" }).kind).toBe("image");
  });

  it("falls back to the diagram, then none", () => {
    expect(resolveSlideVisual(base).kind).toBe("diagram");
    expect(resolveSlideVisual({ title: "x" })).toEqual({ kind: "none", source: null, alt: "" });
    expect(resolveSlideVisual({ ...base, visualPreference: "image" }).kind).toBe("diagram");
  });

  it("uses the image when the diagram cannot be rendered", () => {
    const slide = { ...base, image: remoteImage, visualPreference: "diagram" as const };
    expect(resolveSlideVisual(slide, { diagramAvailable: false }).kind).toBe("image");
  });

  it("returns stored sources with alt text", () => {
    const visual = resolveSlideVisual({ ...base, storedImage: stored });
    expect(visual).toMatchObject({
      kind: "image",
      source: { type: "stored", storagePath: stored.storagePath },
      alt: "Wide banner",
    });
  });
});

async function makeDeck(slide: Record<string, unknown>): Promise<SlideDeck> {
  return {
    deckId: "d",
    outlineId: "o",
    title: "Deck",
    slides: [
      {
        id: "s1",
        order: 0,
        layout: "Definition",
        title: "Slide",
        bullets: ["One"],
        citations: [],
        estimatedMinutes: 3,
        ...slide,
      },
    ],
  } as SlideDeck;
}

async function pngBytes(width: number, height: number, format: "png" | "webp" = "png") {
  const image = sharp({
    create: { width, height, channels: 3, background: { r: 200, g: 30, b: 30 } },
  });
  return format === "png" ? image.png().toBuffer() : image.webp().toBuffer();
}

describe("pptx export with images", () => {
  it("embeds a stored image with preserved aspect ratio and alt text", async () => {
    const deck = await makeDeck({ storedImage: stored, mermaidCode: base.mermaidCode });
    const { images, warnings } = await loadSlideImages("p1", deck, new Set(["s1"]), {
      readStored: async () => pngBytes(400, 100),
      fetchRemote: async () => {
        throw new Error("unused");
      },
    });
    expect(warnings).toEqual([]);

    const buffer = await buildPptxBuffer({
      deck,
      theme: resolveTheme(),
      mermaidPngDataUrls: { s1: "data:image/png;base64," + (await pngBytes(10, 10)).toString("base64") },
      slideImages: images,
    });

    const zip = await JSZip.loadAsync(buffer);
    const media = Object.keys(zip.files).filter(
      (n) => n.startsWith("ppt/media/") && !zip.files[n].dir,
    );
    expect(media).toHaveLength(1);
    const xml = await zip.file("ppt/slides/slide1.xml")!.async("string");
    const ext = /<p:pic>[\s\S]*?<a:ext cx="(\d+)" cy="(\d+)"/.exec(xml);
    expect(ext).not.toBeNull();
    expect(Number(ext![1]) / Number(ext![2])).toBeCloseTo(4, 1);
    expect(xml).toContain("Wide banner");
  });

  it("converts WebP to PNG for PowerPoint", async () => {
    const deck = await makeDeck({ image: remoteImage });
    const { images } = await loadSlideImages("p1", deck, new Set(), {
      readStored: async () => Buffer.alloc(0),
      fetchRemote: async () => pngBytes(50, 50, "webp"),
    });
    expect(images.s1.contentType).toBe("image/png");
  });

  it("warns instead of dropping a failed image silently", async () => {
    const deck = await makeDeck({ image: remoteImage });
    const { images, warnings } = await loadSlideImages("p1", deck, new Set(), {
      readStored: async () => Buffer.alloc(0),
      fetchRemote: async () => {
        throw new Error("blocked");
      },
    });
    expect(images).toEqual({});
    expect(warnings[0].message).toMatch(/^Slide 1: Image could not be loaded/);

    const buffer = await buildPptxBuffer({ deck, theme: resolveTheme(), slideImages: images });
    const zip = await JSZip.loadAsync(buffer);
    const xml = await zip.file("ppt/slides/slide1.xml")!.async("string");
    // The failure is reported through warnings, never printed on the slide.
    expect(xml).not.toContain("Image could not be loaded");
    expect(xml).toContain("One");
  });

  it("places the image beside the columns on a Two-column slide", async () => {
    const deck = await makeDeck({
      layout: "TwoColumn",
      leftColumn: ["Left one"],
      rightColumn: ["Right one"],
      storedImage: stored,
    });
    const { images } = await loadSlideImages("p1", deck, new Set(), {
      readStored: async () => pngBytes(400, 300),
      fetchRemote: async () => Buffer.alloc(0),
    });
    const buffer = await buildPptxBuffer({ deck, theme: resolveTheme(), slideImages: images });
    const zip = await JSZip.loadAsync(buffer);
    const xml = await zip.file("ppt/slides/slide1.xml")!.async("string");
    expect(xml).toContain("<p:pic>");
    expect(xml).toContain("Left one");
    expect(xml).toContain("Right one");
  });

  it("re-resolves an expired hotlink and persists the fresh copy", async () => {
    const deck = await makeDeck({ image: remoteImage });
    const fetched: string[] = [];
    const persisted: string[] = [];
    const { images, warnings } = await loadSlideImages("p1", deck, new Set(), {
      readStored: async () => Buffer.alloc(0),
      fetchRemote: async (url) => {
        fetched.push(url);
        if (url.startsWith("https://example.com/")) throw new Error("status 400");
        return pngBytes(20, 20);
      },
      refreshRemote: async () => ["https://fresh.example/a.png"],
      persistRemote: async (_slideId, _bytes, url) => {
        persisted.push(url);
      },
    });
    expect(warnings).toEqual([]);
    expect(images.s1).toBeDefined();
    expect(fetched.at(-1)).toBe("https://fresh.example/a.png");
    expect(persisted).toEqual(["https://fresh.example/a.png"]);
  });

  it("rejects a stored path outside the project", async () => {
    const deck = await makeDeck({
      storedImage: { ...stored, storagePath: "projects/other/slides/s1/abc.png" },
    });
    const { images, warnings } = await loadSlideImages("p1", deck, new Set(), {
      readStored: async () => pngBytes(10, 10),
      fetchRemote: async () => Buffer.alloc(0),
    });
    expect(images).toEqual({});
    expect(warnings).toHaveLength(1);
  });
});
