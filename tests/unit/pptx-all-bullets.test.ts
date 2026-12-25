import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { BUILTIN_SLIDE_THEMES } from "@/lib/design/slide-themes";
import { buildPptxBuffer } from "@/lib/export/pptx";
import { LAYOUT_TYPES, type SlideDeck } from "@/lib/validation/slide-schema";

const BULLETS = ["Alpha point", "Bravo point", "Charlie point", "Delta point", "Echo point"];

async function exportedText(slide: Record<string, unknown>): Promise<string> {
  const deck = {
    deckId: "d",
    outlineId: "o",
    title: "Deck",
    slides: [
      { id: "s", order: 0, title: "T", bullets: BULLETS, citations: [], estimatedMinutes: 3, ...slide },
    ],
  } as unknown as SlideDeck;
  const zip = await JSZip.loadAsync(
    await buildPptxBuffer({ deck, theme: BUILTIN_SLIDE_THEMES[0] }),
  );
  const parts = await Promise.all(
    Object.keys(zip.files)
      .filter((name) => /^ppt\/(slides|notesSlides)\/[^/]+\.xml$/.test(name))
      .map((name) => zip.file(name)!.async("string")),
  );
  return parts.join("\n");
}

describe("every bullet reaches the exported file", () => {
  it.each(LAYOUT_TYPES)("%s", async (layout) => {
    const text = await exportedText({ layout });
    for (const bullet of BULLETS) expect(text).toContain(bullet);
  });

  it.each([1, 6])("ComparisonTable with %i table rows", async (rows) => {
    const text = await exportedText({
      layout: "ComparisonTable",
      table: { headers: ["A", "B"], rows: Array.from({ length: rows }, () => ["x", "y"]) },
    });
    for (const bullet of BULLETS) expect(text).toContain(bullet);
  });

  it("TwoColumn with its own column text", async () => {
    const text = await exportedText({
      layout: "TwoColumn",
      leftColumn: ["Left"],
      rightColumn: ["Right"],
    });
    for (const bullet of BULLETS) expect(text).toContain(bullet);
  });

  it("a hand-arranged slide keeps its subtitle in the notes", async () => {
    const text = await exportedText({
      layout: "Definition",
      subtitle: "Unit one overview",
      boxes: [{ id: "t", kind: "title", x: 5, y: 5, w: 80, h: 10 }],
    });
    expect(text).toContain("Unit one overview");
    for (const bullet of BULLETS) expect(text).toContain(bullet);
  });
});
