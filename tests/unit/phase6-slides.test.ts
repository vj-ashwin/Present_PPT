import { describe, it, expect } from "vitest";
import {
  SlideDeckSchema,
  SlideSchema,
  CitationSchema,
  SlideImageSchema,
  LAYOUT_TYPES,
  LAYOUT_LABELS,
  repairSlideDeck,
  slideDeckSignature,
  type SlideDeck,
  type Slide,
  type Citation,
  type SlideImage,
} from "@/lib/validation/slide-schema";

describe("Phase 6 - Slide Deck Schema", () => {
  const minimalCitation: Citation = {
    sourceId: "src-1",
    location: { kind: "page", page: 5 },
    headingPath: ["Chapter 1", "Section 1.1"],
    quoteSnippet: "Key finding...",
  };

  const minimalImage: SlideImage = {
    url: "https://example.com/img.jpg",
    thumbnailUrl: "https://example.com/img_thumb.jpg",
    title: "Test Image",
    attribution: "Author, CC BY 4.0",
    license: "CC BY 4.0",
  };

  const minimalSlide: Slide = {
    id: "slide-1",
    order: 0,
    layout: "Title",
    title: "Welcome",
    bullets: [],
    citations: [],
    estimatedMinutes: 3,
  };

  const minimalDeck: SlideDeck = {
    deckId: "deck-1",
    outlineId: "outline-1",
    title: "Test Lecture",
    slides: [minimalSlide],
  };

  it("validates a minimal slide deck", () => {
    const result = SlideDeckSchema.safeParse(minimalDeck);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.deckId).toBe("deck-1");
      expect(result.data.slides).toHaveLength(1);
    }
  });

  it("validates all layout types", () => {
    for (const layout of LAYOUT_TYPES) {
      const slide: Slide = {
        ...minimalSlide,
        id: `slide-${layout}`,
        layout,
      };
      const result = SlideSchema.safeParse(slide);
      expect(result.success).toBe(true);
    }
  });

  it("rejects invalid layout", () => {
    const slide = { ...minimalSlide, layout: "InvalidLayout" as const };
    const result = SlideSchema.safeParse(slide);
    expect(result.success).toBe(false);
  });

  it("validates citations with all location kinds", () => {
    const pageCitation: Citation = {
      sourceId: "src-1",
      location: { kind: "page", page: 10 },
      headingPath: [],
    };
    const timestampCitation: Citation = {
      sourceId: "src-2",
      location: { kind: "timestamp", seconds: 125 },
      headingPath: [],
    };
    const urlCitation: Citation = {
      sourceId: "src-3",
      location: { kind: "url", url: "https://example.com/article" },
      headingPath: [],
    };

    expect(CitationSchema.safeParse(pageCitation).success).toBe(true);
    expect(CitationSchema.safeParse(timestampCitation).success).toBe(true);
    expect(CitationSchema.safeParse(urlCitation).success).toBe(true);
  });

  it("rejects citation with invalid URL", () => {
    const citation = {
      ...minimalCitation,
      location: { kind: "url", url: "not-a-url" },
    };
    expect(CitationSchema.safeParse(citation).success).toBe(false);
  });

  it("validates slide image with all required fields", () => {
    const result = SlideImageSchema.safeParse(minimalImage);
    expect(result.success).toBe(true);
  });

  it("rejects slide image with missing attribution", () => {
    const image = { ...minimalImage, attribution: "" };
    expect(SlideImageSchema.safeParse(image).success).toBe(false);
  });

  it("enforces max bullets (7)", () => {
    const slide = {
      ...minimalSlide,
      bullets: Array(8).fill("bullet"),
    };
    expect(SlideSchema.safeParse(slide).success).toBe(false);
  });

  it("enforces max citations (8)", () => {
    const slide = {
      ...minimalSlide,
      citations: Array(9).fill(minimalCitation),
    };
    expect(SlideSchema.safeParse(slide).success).toBe(false);
  });

  it("enforces max slides in deck (40)", () => {
    const deck = {
      ...minimalDeck,
      slides: Array(41).fill(null).map((_, i) => ({ ...minimalSlide, id: `s${i}`, order: i })),
    };
    expect(SlideDeckSchema.safeParse(deck).success).toBe(false);
  });

  it("validates ConceptDiagram with mermaidCode", () => {
    const slide: Slide = {
      ...minimalSlide,
      id: "slide-cd",
      layout: "ConceptDiagram",
      mermaidCode: "mindmap\n  root((Topic))\n    A[Point]",
      mermaidType: "mindmap",
    };
    expect(SlideSchema.safeParse(slide).success).toBe(true);
  });

  it("validates ComparisonTable with headers and rows", () => {
    const slide: Slide = {
      ...minimalSlide,
      id: "slide-ct",
      layout: "ComparisonTable",
      table: {
        headers: ["Feature", "A", "B"],
        rows: [["Speed", "Fast", "Slow"], ["Cost", "Low", "High"]],
      },
    };
    expect(SlideSchema.safeParse(slide).success).toBe(true);
  });

  it("validates TwoColumn with left/right columns", () => {
    const slide: Slide = {
      ...minimalSlide,
      id: "slide-tc",
      layout: "TwoColumn",
      leftColumn: ["Point A", "Point B"],
      rightColumn: ["Detail A", "Detail B"],
    };
    expect(SlideSchema.safeParse(slide).success).toBe(true);
  });

  it("validates WorkedExample with equation", () => {
    const slide: Slide = {
      ...minimalSlide,
      id: "slide-we",
      layout: "WorkedExample",
      equation: "E = mc^2",
    };
    expect(SlideSchema.safeParse(slide).success).toBe(true);
  });

  it("validates ExamQA layout", () => {
    const slide: Slide = {
      ...minimalSlide,
      id: "slide-eq",
      layout: "ExamQA",
      bullets: ["What is X?", "Explain Y"],
      speakerNotes: "Answers: X is... Y is...",
    };
    expect(SlideSchema.safeParse(slide).success).toBe(true);
  });
});

describe("Phase 6 - repairSlideDeck", () => {
  const minimalCitation: Citation = {
    sourceId: "src-1",
    location: { kind: "page", page: 5 },
    headingPath: [],
  };

  const minimalDeck: SlideDeck = {
    deckId: "deck-1",
    outlineId: "outline-1",
    title: "Test Lecture",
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

  it("returns valid deck unchanged", () => {
    const repaired = repairSlideDeck(minimalDeck);
    expect(repaired).toEqual(minimalDeck);
  });

  it("trims whitespace from slide fields", () => {
    const dirtyDeck = {
      ...minimalDeck,
      title: "  Test Lecture  ",
      slides: [
        {
          ...minimalDeck.slides[0],
          title: "  Welcome  ",
          bullets: ["  bullet 1  ", "  bullet 2  "],
          speakerNotes: "  Notes  ",
        },
      ],
    };

    const repaired = repairSlideDeck(dirtyDeck);
    expect(repaired).not.toBeNull();
    if (repaired) {
      expect(repaired.title).toBe("Test Lecture");
      expect(repaired.slides[0].title).toBe("Welcome");
      expect(repaired.slides[0].bullets).toEqual(["bullet 1", "bullet 2"]);
      expect(repaired.slides[0].speakerNotes).toBe("Notes");
    }
  });

  it("returns null for completely invalid deck", () => {
    const invalid = { title: 123, slides: "not an array" };
    expect(repairSlideDeck(invalid)).toBeNull();
  });

  it("repairs deck with extra whitespace in string fields", () => {
    const dirtyDeck = {
      ...minimalDeck,
      title: "  Test Lecture  ",
      slides: [
        {
          ...minimalDeck.slides[0],
          title: "  Welcome  ",
          bullets: ["  bullet 1  ", "  bullet 2  "],
        },
      ],
    };

    const repaired = repairSlideDeck(dirtyDeck);
    expect(repaired).not.toBeNull();
    if (repaired) {
      expect(repaired.title).toBe("Test Lecture");
      expect(repaired.slides[0].title).toBe("Welcome");
      expect(repaired.slides[0].bullets).toEqual(["bullet 1", "bullet 2"]);
    }
  });
});

describe("Phase 6 - slideDeckSignature", () => {
  const deck: SlideDeck = {
    deckId: "deck-1",
    outlineId: "outline-1",
    title: "Test Lecture",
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

  it("produces consistent signature for same deck", () => {
    const sig1 = slideDeckSignature(deck);
    const sig2 = slideDeckSignature(deck);
    expect(sig1).toBe(sig2);
  });

  it("changes when slide content changes", () => {
    const sig1 = slideDeckSignature(deck);
    const modifiedDeck = { ...deck, slides: [{ ...deck.slides[0], title: "Changed" }] };
    const sig2 = slideDeckSignature(modifiedDeck);
    expect(sig1).not.toBe(sig2);
  });

  it("includes all relevant slide fields", () => {
    const sig = slideDeckSignature(deck);
    const parsed = JSON.parse(sig);
    expect(parsed.deckId).toBe("deck-1");
    expect(parsed.outlineId).toBe("outline-1");
    expect(parsed.title).toBe("Test Lecture");
    expect(parsed.slides).toHaveLength(1);
    expect(parsed.slides[0]).toHaveProperty("id");
    expect(parsed.slides[0]).toHaveProperty("order");
    expect(parsed.slides[0]).toHaveProperty("layout");
    expect(parsed.slides[0]).toHaveProperty("title");
    expect(parsed.slides[0]).toHaveProperty("bullets");
    expect(parsed.slides[0]).toHaveProperty("citations");
    expect(parsed.slides[0]).toHaveProperty("estimatedMinutes");
  });
});

describe("Phase 6 - Layout labels", () => {
  it("has label for every layout type", () => {
    for (const layout of LAYOUT_TYPES) {
      expect(LAYOUT_LABELS[layout]).toBeDefined();
      expect(typeof LAYOUT_LABELS[layout]).toBe("string");
      expect(LAYOUT_LABELS[layout].length).toBeGreaterThan(0);
    }
  });

  it("labels match expected values", () => {
    expect(LAYOUT_LABELS.Title).toBe("Title");
    expect(LAYOUT_LABELS.Agenda).toBe("Agenda");
    expect(LAYOUT_LABELS.Definition).toBe("Definition");
    expect(LAYOUT_LABELS.ConceptDiagram).toBe("Concept + Diagram");
    expect(LAYOUT_LABELS.WorkedExample).toBe("Worked Example");
    expect(LAYOUT_LABELS.ComparisonTable).toBe("Comparison Table");
    expect(LAYOUT_LABELS.TwoColumn).toBe("Two-Column");
    expect(LAYOUT_LABELS.Summary).toBe("Summary");
    expect(LAYOUT_LABELS.ExamQA).toBe("Exam Q&A");
  });
});

describe("Phase 6 - Citation preservation in regeneration", () => {
  const originalCitations: Citation[] = [
    { sourceId: "src-1", location: { kind: "page", page: 5 }, headingPath: ["Ch 1"], quoteSnippet: "text" },
    { sourceId: "src-2", location: { kind: "timestamp", seconds: 120 }, headingPath: [], quoteSnippet: "text" },
  ];

  it("preserves citation structure when reconciling", () => {
    // This test verifies the citation schema allows the fields
    // that the reconciliation logic in slides.ts uses
    for (const c of originalCitations) {
      expect(CitationSchema.safeParse(c).success).toBe(true);
    }
  });
});