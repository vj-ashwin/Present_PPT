import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { buildPptxBuffer } from "@/lib/export/pptx";
import { BUILTIN_SLIDE_THEMES } from "@/lib/design/slide-themes";
import type { SlideDeck } from "@/lib/validation/slide-schema";

const LAYOUTS = [
  "Title",
  "Agenda",
  "Definition",
  "ConceptDiagram",
  "WorkedExample",
  "ComparisonTable",
  "TwoColumn",
  "Summary",
  "ExamQA",
] as const;

function deck(extra: Record<string, Partial<Record<string, unknown>>> = {}): SlideDeck {
  return {
    deckId: "d",
    outlineId: "o",
    title: "Quality deck",
    slides: LAYOUTS.map((layout, order) => ({
      id: `s${order}`,
      order,
      layout,
      title: `${layout} slide with a reasonably long title for the header zone`,
      subtitle: layout === "ComparisonTable" ? "Seven rows of comparison" : undefined,
      bullets: ["Point one is stated here", "Point two is stated here", "Point three"],
      leftColumn: ["Left a", "Left b"],
      rightColumn: ["Right a", "Right b"],
      equation: layout === "WorkedExample" || layout === "Definition" ? "E = m c^2" : undefined,
      table:
        layout === "ComparisonTable"
          ? {
              headers: ["Aspect", "Open cycle", "Closed cycle"],
              rows: Array.from({ length: 12 }, (_, i) => [
                `Row ${i + 1}`,
                "A fairly long description of the open cycle behaviour in this row",
                "A fairly long description of the closed cycle behaviour in this row",
              ]),
            }
          : undefined,
      citations: [
        { sourceId: "src-1", location: { kind: "page", page: 4 }, headingPath: ["Ch 1"] },
      ],
      speakerNotes: "Notes",
      estimatedMinutes: 3,
      ...extra[layout],
    })),
  } as unknown as SlideDeck;
}

async function unzip(theme = BUILTIN_SLIDE_THEMES[0]) {
  const buffer = await buildPptxBuffer({
    deck: deck(),
    theme,
    sourceTitles: { "src-1": "Marine Energy Handbook" },
  });
  return JSZip.loadAsync(buffer);
}

describe("pptx export quality", () => {
  it("writes only valid colours and single-family fonts", async () => {
    const zip = await unzip();
    const files = Object.keys(zip.files).filter((n) => /ppt\/(slides|slideLayouts|slideMasters)\/[^/]+\.xml$/.test(n));
    for (const name of files) {
      const xml = await zip.file(name)!.async("string");
      expect(xml, name).not.toMatch(/srgbClr val="#/);
      expect(xml, name).not.toMatch(/typeface="[^"]*,/);
    }
  });

  it("uses a title placeholder and a slide master per theme", async () => {
    const zip = await unzip();
    const slide = await zip.file("ppt/slides/slide3.xml")!.async("string");
    expect(slide).toMatch(/<p:ph[^>]*type="title"/);
    const layouts = Object.keys(zip.files).filter((n) => /slideLayouts\/slideLayout\d+\.xml$/.test(n));
    expect(layouts.length).toBeGreaterThanOrEqual(3);
  });

  it("continues a long comparison table on extra slides", async () => {
    const zip = await unzip();
    const slides = Object.keys(zip.files).filter((n) => /ppt\/slides\/slide\d+\.xml$/.test(n));
    expect(slides.length).toBeGreaterThan(LAYOUTS.length);
    const titles = await Promise.all(slides.map((n) => zip.file(n)!.async("string")));
    expect(titles.some((xml) => xml.includes("(cont.)"))).toBe(true);
  });

  it("names sources in speaker notes", async () => {
    const zip = await unzip();
    const notes = await Promise.all(
      Object.keys(zip.files)
        .filter((n) => /ppt\/notesSlides\/notesSlide\d+\.xml$/.test(n))
        .map((n) => zip.file(n)!.async("string")),
    );
    expect(notes.some((xml) => xml.includes("Marine Energy Handbook"))).toBe(true);
    expect(notes.some((xml) => xml.includes("src-1"))).toBe(false);
  });

  it("builds every built-in theme without error", async () => {
    for (const theme of BUILTIN_SLIDE_THEMES) {
      await expect(unzip(theme)).resolves.toBeDefined();
    }
  });
});
