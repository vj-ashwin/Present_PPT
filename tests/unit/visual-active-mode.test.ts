import { describe, expect, it, vi } from "vitest";
import JSZip from "jszip";
import sharp from "sharp";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: vi.fn() }));

import { resolveSlideVisual } from "@/lib/visuals/resolve-slide-visual";
import { buildPptxBuffer } from "@/lib/export/pptx";
import { loadSlideImages } from "@/lib/export/load-slide-images";
import type { SlideDeck } from "@/lib/validation/slide-schema";
import type { SlideTheme } from "@/lib/validation/theme-schema";

const theme: SlideTheme = {
  id: "t",
  name: "T",
  source: "builtin",
  background: "#ffffff",
  surface: "#eeeeee",
  primary: "#111111",
  accent: "#2255aa",
  text: "#111111",
  muted: "#666666",
  headingFont: "Georgia, serif",
  bodyFont: "Segoe UI, sans-serif",
  headerStyle: "bar",
};

const stored = {
  storagePath: "projects/p1/slides/s1/abc.png",
  contentType: "image/png" as const,
  width: 400,
  height: 300,
  bytes: 10,
  alt: "Photo",
  source: "upload" as const,
};

const slide = {
  title: "Slide",
  mermaidCode: "flowchart TD\n A-->B",
  storedImage: stored,
};

describe("visual.activeMode", () => {
  it("shows exactly the selected visual", () => {
    expect(resolveSlideVisual({ ...slide, visual: { activeMode: "image" } }).kind).toBe("image");
    expect(resolveSlideVisual({ ...slide, visual: { activeMode: "mermaid" } }).kind).toBe("diagram");
  });

  it("wins over the legacy preference", () => {
    expect(
      resolveSlideVisual({ ...slide, visualPreference: "image", visual: { activeMode: "mermaid" } }).kind,
    ).toBe("diagram");
  });

  it("falls back inside the same slot when the chosen mode has no content", () => {
    const { mermaidCode: _code, ...noDiagram } = slide;
    void _code;
    expect(resolveSlideVisual({ ...noDiagram, visual: { activeMode: "mermaid" } }).kind).toBe("image");
  });
});

describe("export places only the selected visual in its own slide", () => {
  async function exportDeck(activeMode: "image" | "mermaid") {
    const png = await sharp({
      create: { width: 40, height: 30, channels: 3, background: "#cc3333" },
    })
      .png()
      .toBuffer();
    const diagramPng = `data:image/png;base64,${(
      await sharp({ create: { width: 40, height: 30, channels: 3, background: "#33cc33" } })
        .png()
        .toBuffer()
    ).toString("base64")}`;

    const deck = {
      deckId: "d",
      title: "Deck",
      slides: ["s0", "s1", "s2"].map((id, order) => ({
        id,
        order,
        layout: "Definition",
        title: `Slide ${order}`,
        bullets: ["a"],
        citations: [],
        ...(id === "s1"
          ? {
              mermaidCode: "flowchart TD\n A-->B",
              storedImage: { ...stored, storagePath: "projects/p1/slides/s1/abc.png" },
              visual: { activeMode },
            }
          : {}),
      })),
    } as unknown as SlideDeck;

    const { images } = await loadSlideImages("p1", deck, new Set(["s1"]), {
      readStored: async () => png,
      fetchRemote: async () => Buffer.alloc(0),
    });
    const buffer = await buildPptxBuffer({
      deck,
      theme,
      mermaidPngDataUrls: { s1: diagramPng },
      slideImages: images,
    });
    const zip = await JSZip.loadAsync(buffer);
    const slideFiles = Object.keys(zip.files).filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f));
    const pics = async (n: number) =>
      ((await zip.file(`ppt/slides/slide${n}.xml`)!.async("string")).match(/<p:pic>/g) ?? []).length;
    return { slideCount: slideFiles.length, pics: [await pics(1), await pics(2), await pics(3)] };
  }

  it("image mode: one picture, on slide 2 only, no extra slides", async () => {
    const result = await exportDeck("image");
    expect(result.slideCount).toBe(3);
    expect(result.pics).toEqual([0, 1, 0]);
  });

  it("mermaid mode: one picture, on slide 2 only", async () => {
    const result = await exportDeck("mermaid");
    expect(result.slideCount).toBe(3);
    expect(result.pics).toEqual([0, 1, 0]);
  });
});
