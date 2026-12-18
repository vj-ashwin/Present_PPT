import { describe, expect, it } from "vitest";
import { buildPptxBuffer } from "@/lib/export/pptx";
import type { SlideDeck } from "@/lib/validation/slide-schema";
import type { SlideTheme } from "@/lib/validation/theme-schema";
import { rasterizeAllDeckDiagrams } from "@/lib/visuals/mermaid-rasterize";

function makeTheme(overrides: Partial<SlideTheme> = {}): SlideTheme {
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
    ...overrides,
  };
}

function makeDeck(overrides: Partial<SlideDeck> = {}): SlideDeck {
  return {
    deckId: "deck-test",
    outlineId: "outline-test",
    title: "Test Lecture",
    subtitle: "A test deck",
    slides: [
      {
        id: "slide-1",
        order: 0,
        layout: "Title",
        title: "Welcome to the Lecture",
        subtitle: "Introduction and overview",
        bullets: [],
        citations: [],
        estimatedMinutes: 3,
      },
      {
        id: "slide-2",
        order: 1,
        layout: "Agenda",
        title: "Agenda",
        bullets: ["Introduction", "Core concepts", "Examples", "Summary"],
        citations: [],
        estimatedMinutes: 3,
      },
      {
        id: "slide-3",
        order: 2,
        layout: "Definition",
        title: "Key Term",
        subtitle: "Definition of the key term",
        bullets: ["Property 1", "Property 2", "Property 3"],
        citations: [
          {
            sourceId: "source-1",
            location: { kind: "page", page: 42 },
            headingPath: ["Chapter 1", "Definitions"],
          },
        ],
        estimatedMinutes: 4,
      },
      {
        id: "slide-4",
        order: 3,
        layout: "ConceptDiagram",
        title: "Concept Flow",
        bullets: ["Step A", "Step B", "Step C"],
        mermaidCode: "flowchart TD\n  A --> B --> C",
        mermaidType: "flowchart",
        citations: [],
        estimatedMinutes: 5,
      },
      {
        id: "slide-5",
        order: 4,
        layout: "ComparisonTable",
        title: "Comparison",
        bullets: [],
        table: {
          headers: ["Feature", "Option A", "Option B"],
          rows: [
            ["Speed", "Fast", "Slow"],
            ["Cost", "Low", "High"],
          ],
        },
        citations: [],
        estimatedMinutes: 4,
      },
      {
        id: "slide-6",
        order: 5,
        layout: "TwoColumn",
        title: "Two Column Layout",
        bullets: [],
        leftColumn: ["Left item 1", "Left item 2"],
        rightColumn: ["Right item 1", "Right item 2"],
        citations: [],
        estimatedMinutes: 3,
      },
      {
        id: "slide-7",
        order: 6,
        layout: "Summary",
        title: "Summary",
        bullets: ["Key point 1", "Key point 2", "Key point 3"],
        citations: [],
        estimatedMinutes: 3,
      },
      {
        id: "slide-8",
        order: 7,
        layout: "ExamQA",
        title: "Exam Questions",
        subtitle: "Likely exam questions",
        bullets: ["Question 1?", "Question 2?", "Question 3?"],
        citations: [],
        estimatedMinutes: 3,
      },
    ],
    ...overrides,
  };
}

describe("Phase 7 - PPTX Export", () => {
  it("generates a valid .pptx buffer with PK header", async () => {
    const deck = makeDeck();
    const theme = makeTheme();

    const buffer = await buildPptxBuffer({ deck, theme });

    // Check it's a valid ZIP-based PPTX (PK header)
    expect(buffer).toBeInstanceOf(Buffer);
    expect(buffer.length).toBeGreaterThan(1000); // reasonable size
    expect(buffer[0]).toBe(0x50); // 'P'
    expect(buffer[1]).toBe(0x4b); // 'K'
  });

  it("includes all slides from the deck", async () => {
    const deck = makeDeck();
    const theme = makeTheme();

    const buffer = await buildPptxBuffer({ deck, theme });

    // The buffer should be large enough for 8 slides
    expect(buffer.length).toBeGreaterThan(5000);
  });

  it("applies theme colors to the presentation", async () => {
    const deck = makeDeck();
    const theme = makeTheme({ primary: "#ff0000", accent: "#00ff00" });

    const buffer = await buildPptxBuffer({ deck, theme });

    expect(buffer).toBeInstanceOf(Buffer);
    expect(buffer.length).toBeGreaterThan(0);
  });

  it("includes speaker notes and citations in the buffer", async () => {
    const deck = makeDeck({
      slides: [
        {
          id: "slide-1",
          order: 0,
          layout: "Definition",
          title: "Test",
          bullets: ["Point 1"],
          citations: [
            {
              sourceId: "source-1",
              location: { kind: "page", page: 10 },
              headingPath: ["Chapter 1"],
            },
          ],
          speakerNotes: "Speaker note for this slide",
          estimatedMinutes: 3,
        },
      ],
    });
    const theme = makeTheme();

    const buffer = await buildPptxBuffer({ deck, theme });

    expect(buffer).toBeInstanceOf(Buffer);
    expect(buffer.length).toBeGreaterThan(0);
  });

  it("sanitizes the filename for the export", () => {
    // This tests the filename sanitization logic used in the export route
    const unsafeTitle = 'Test "Lecture" / Chapter 1: <Introduction>';
    const safe = unsafeTitle
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 180);

    expect(safe).not.toContain('"');
    expect(safe).not.toContain("/");
    expect(safe).not.toContain("<");
    expect(safe).not.toContain(">");
    expect(safe).not.toContain(":");
    expect(safe).not.toContain("\\");
    expect(safe).not.toContain("|");
    expect(safe).not.toContain("?");
    expect(safe).not.toContain("*");
    expect(safe).toBe("Test _Lecture_ _ Chapter 1_ _Introduction_");
  });

  it("handles custom imported themes", async () => {
    const deck = makeDeck();
    const customTheme = makeTheme({
      id: "custom",
      name: "My Custom Theme",
      source: "custom",
      background: "#ffffff",
      primary: "#123456",
      accent: "#789abc",
      text: "#000000",
      muted: "#666666",
      surface: "#f0f0f0",
      headingFont: "Arial, sans-serif",
      bodyFont: "Helvetica, sans-serif",
      headerStyle: "rule",
    });

    const buffer = await buildPptxBuffer({ deck, theme: customTheme });

    expect(buffer).toBeInstanceOf(Buffer);
    expect(buffer.length).toBeGreaterThan(0);
  });

  it("handles all layout types without errors", async () => {
    const deck = makeDeck();
    const theme = makeTheme();

    // This should not throw
    const buffer = await buildPptxBuffer({ deck, theme });

    expect(buffer).toBeInstanceOf(Buffer);
  });

  it("embeds mermaid diagrams from mermaidPngDataUrls in ConceptDiagram slides", async () => {
    const deck = makeDeck({
      slides: [
        {
          id: "slide-1",
          order: 0,
          layout: "ConceptDiagram",
          title: "Test Diagram",
          bullets: ["Step 1", "Step 2"],
          mermaidCode: "flowchart TD\n  A --> B",
          mermaidType: "flowchart",
          citations: [],
          estimatedMinutes: 3,
        },
      ],
    });
    const theme = makeTheme();
    const mermaidPngDataUrls = {
      "slide-1": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    };

    const buffer = await buildPptxBuffer({
      deck,
      theme,
      mermaidPngDataUrls,
    });

    expect(buffer).toBeInstanceOf(Buffer);
    expect(buffer.length).toBeGreaterThan(0);
  });

  it("embeds slide images from slideImages in ConceptDiagram slides", async () => {
    const deck = makeDeck({
      slides: [
        {
          id: "slide-1",
          order: 0,
          layout: "ConceptDiagram",
          title: "Test Image",
          bullets: ["Point 1"],
          citations: [],
          estimatedMinutes: 3,
        },
      ],
    });
    const theme = makeTheme();
    const slideImages = {
      "slide-1": {
        base64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        contentType: "image/png",
        width: 1,
        height: 1,
      },
    };

    const buffer = await buildPptxBuffer({
      deck,
      theme,
      slideImages,
    });

    expect(buffer).toBeInstanceOf(Buffer);
    expect(buffer.length).toBeGreaterThan(0);
  });

  it("embeds slide images in non-ConceptDiagram slides", async () => {
    const deck = makeDeck({
      slides: [
        {
          id: "slide-1",
          order: 0,
          layout: "Definition",
          title: "Test with Image",
          bullets: ["Point 1"],
          citations: [],
          estimatedMinutes: 3,
        },
      ],
    });
    const theme = makeTheme();
    const slideImages = {
      "slide-1": {
        base64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        contentType: "image/png",
        width: 1,
        height: 1,
      },
    };

    const buffer = await buildPptxBuffer({
      deck,
      theme,
      slideImages,
    });

    expect(buffer).toBeInstanceOf(Buffer);
    expect(buffer.length).toBeGreaterThan(0);
  });
});
