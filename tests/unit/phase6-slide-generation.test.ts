import { describe, expect, it } from "vitest";
import {
  SlideDeckSchema,
  SlideImageSchema,
  repairSlideDeck,
  type SlideDeck,
} from "@/lib/validation/slide-schema";
import {
  estimateSlideRemainingSeconds,
  slideGenerationLabel,
  slideGenerationPercent,
  type SlideGenerationProgress,
} from "@/lib/projects/progress";

const image = {
  url: "https://example.com/diagram.png",
  thumbnailUrl: "https://example.com/diagram-thumb.png",
  title: "Cell diagram",
  attribution: "Example Author, CC BY 4.0",
  license: "CC BY 4.0",
};

function progress(
  overrides: Partial<SlideGenerationProgress> = {},
): SlideGenerationProgress {
  return {
    stage: "generating",
    slidesCompleted: 0,
    totalSlides: 14,
    currentBatch: 0,
    totalBatches: 4,
    startedAt: null,
    updatedAt: null,
    error: null,
    ...overrides,
  };
}

describe("Phase 6 fix - repairSlideDeck normalization", () => {
  it("turns null optional fields into absent fields instead of failing", () => {
    const raw = {
      deckId: "deck-1",
      outlineId: "outline-1",
      title: "  Lecture  ",
      subtitle: null,
      slides: [
        {
          id: "slide-1",
          order: 0,
          layout: "Definition",
          title: "  Chapter 1  ",
          subtitle: null,
          bullets: ["  First point  ", null, "  "],
          leftColumn: null,
          rightColumn: null,
          table: null,
          equation: null,
          mermaidCode: null,
          mermaidType: null,
          image: null,
          speakerNotes: null,
          suggestedVisual: null,
          citations: null,
          estimatedMinutes: null,
        },
      ],
    };

    const repaired = repairSlideDeck(raw);
    expect(repaired).not.toBeNull();
    if (!repaired) return;

    const slide = repaired.slides[0];
    expect(repaired.title).toBe("Lecture");
    expect(repaired.subtitle).toBeUndefined();
    expect(slide.title).toBe("Chapter 1");
    expect(slide.bullets).toEqual(["First point"]);
    expect(slide.leftColumn).toBeUndefined();
    expect(slide.table).toBeUndefined();
    expect(slide.citations).toEqual([]);
    expect(slide.estimatedMinutes).toBe(3);
    expect(SlideDeckSchema.safeParse(repaired).success).toBe(true);
  });

  it("truncates over-limit bullets and caps the bullet count", () => {
    const raw = {
      deckId: "deck-1",
      outlineId: "outline-1",
      title: "Lecture",
      slides: [
        {
          id: "slide-1",
          order: 0,
          layout: "Summary",
          title: "Recap",
          bullets: [
            "a".repeat(500),
            "Two",
            "Three",
            "Four",
            "Five",
            "Six",
            "Seven",
            "Eight",
          ],
          citations: [],
          estimatedMinutes: 3,
        },
      ],
    };

    const repaired = repairSlideDeck(raw);
    expect(repaired).not.toBeNull();
    if (!repaired) return;

    expect(repaired.slides[0].bullets).toHaveLength(7);
    expect(repaired.slides[0].bullets[0]).toHaveLength(200);
  });

  it("maps outline-style layout aliases onto deck layouts", () => {
    const raw = {
      deckId: "deck-1",
      outlineId: "outline-1",
      title: "Lecture",
      slides: [
        {
          id: "slide-1",
          order: 0,
          layout: "FormulaExample",
          title: "Worked problem",
          bullets: ["Step one"],
          citations: [],
          estimatedMinutes: 3,
        },
        {
          id: "slide-2",
          order: 1,
          layout: "Flowchart",
          title: "Process",
          bullets: ["Step one"],
          citations: [],
          estimatedMinutes: 3,
        },
      ],
    };

    const repaired = repairSlideDeck(raw);
    expect(repaired).not.toBeNull();
    if (!repaired) return;

    expect(repaired.slides[0].layout).toBe("WorkedExample");
    expect(repaired.slides[1].layout).toBe("ConceptDiagram");
  });

  it("accepts outline field names (keyPoints, sourceCitations, notes)", () => {
    const raw = {
      deckId: "deck-1",
      outlineId: "outline-1",
      title: "Lecture",
      slides: [
        {
          id: "slide-1",
          order: 0,
          layout: "Definition",
          title: "Sources of microflora",
          keyPoints: ["Native flora lives in water", "Transient flora arrives in handling"],
          sourceCitations: [
            {
              sourceId: "src-1",
              location: { kind: "page", page: 11 },
              headingPath: ["Chapter 1"],
            },
          ],
          notes: "Speaker explanation",
          estimatedMinutes: 3,
        },
      ],
    };

    const repaired = repairSlideDeck(raw);
    expect(repaired).not.toBeNull();
    if (!repaired) return;

    const slide = repaired.slides[0];
    expect(slide.bullets).toEqual([
      "Native flora lives in water",
      "Transient flora arrives in handling",
    ]);
    expect(slide.citations).toHaveLength(1);
    expect(slide.citations[0].location).toEqual({ kind: "page", page: 11 });
    expect(slide.speakerNotes).toBe("Speaker explanation");
  });

  it("preserves valid Mermaid diagrams, images, and citations", () => {
    const raw = {
      deckId: "deck-1",
      outlineId: "outline-1",
      title: "Lecture",
      slides: [
        {
          id: "slide-1",
          order: 0,
          layout: "ConceptDiagram",
          title: "Cell structure",
          bullets: ["Nucleus", "Mitochondria"],
          mermaidType: "mindmap",
          mermaidCode: "mindmap\n  root((Cell))\n    Nucleus",
          image,
          citations: [
            {
              sourceId: "src-1",
              location: { kind: "page", page: 4 },
              headingPath: ["Chapter 1"],
              quoteSnippet: "Cells contain organelles.",
            },
            {
              sourceId: "src-1",
              location: { kind: "page", page: 0 },
              headingPath: [],
            },
            {
              sourceId: "src-1",
              location: { kind: "url", url: "not-a-url" },
              headingPath: [],
            },
          ],
          estimatedMinutes: 4,
        },
      ],
    };

    const repaired = repairSlideDeck(raw);
    expect(repaired).not.toBeNull();
    if (!repaired) return;

    const slide = repaired.slides[0];
    expect(slide.mermaidType).toBe("mindmap");
    expect(slide.mermaidCode).toContain("root((Cell))");
    expect(slide.image).toEqual(image);
    expect(slide.citations).toHaveLength(1);
    expect(slide.citations[0].quoteSnippet).toBe(
      "Cells contain organelles.",
    );
  });

  it("keeps unsupported image payloads from failing the remaining slides", () => {
    const raw = {
      deckId: "deck-1",
      outlineId: "outline-1",
      title: "Lecture",
      slides: [
        {
          id: "slide-1",
          order: 0,
          layout: "Definition",
          title: "Term",
          bullets: [],
          image: { url: "not-a-url" },
          citations: [],
          estimatedMinutes: 3,
        },
      ],
    };

    const repaired = repairSlideDeck(raw);
    expect(repaired).not.toBeNull();
    if (!repaired) return;

    expect(repaired.slides[0].image).toBeUndefined();
    expect(SlideImageSchema.safeParse(repaired.slides[0].image).success).toBe(
      false,
    );
  });

  it("still rejects responses with no usable slides", () => {
    expect(repairSlideDeck({ title: "Lecture", slides: [] })).toBeNull();
    expect(repairSlideDeck({ title: "Lecture", slides: "nope" })).toBeNull();
    expect(repairSlideDeck(null)).toBeNull();
  });

  it("keeps a valid deck unchanged", () => {
    const deck: SlideDeck = {
      deckId: "deck-1",
      outlineId: "outline-1",
      title: "Lecture",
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

    expect(repairSlideDeck(deck)).toEqual(deck);
  });
});

describe("Phase 6 fix - slide generation progress", () => {
  it("reports live counts in the requested format", () => {
    expect(
      slideGenerationLabel(
        progress({ slidesCompleted: 8, totalSlides: 14 }),
      ),
    ).toBe("Generating slides: 8 / 14 completed (6 remaining)");
  });

  it("computes percent from completed slides", () => {
    expect(slideGenerationPercent(progress())).toBe(0);
    expect(
      slideGenerationPercent(progress({ slidesCompleted: 7 })),
    ).toBe(50);
    expect(
      slideGenerationPercent(
        progress({ slidesCompleted: 14, stage: "completed" }),
      ),
    ).toBe(100);
    expect(slideGenerationPercent(progress({ totalSlides: 0 }))).toBeNull();
  });

  it("estimates remaining time from the observed per-slide rate", () => {
    const startedAt = new Date("2026-01-01T00:00:00.000Z").toISOString();
    const now = Date.parse("2026-01-01T00:00:40.000Z"); // 40s for 4 slides

    const remaining = estimateSlideRemainingSeconds(
      progress({ slidesCompleted: 4, startedAt }),
      now,
    );

    // 10s per slide for the remaining 10 slides.
    expect(remaining).toBe(100);
  });

  it("does not invent an estimate before the first batch", () => {
    expect(
      estimateSlideRemainingSeconds(
        progress({ slidesCompleted: 0 }),
        Date.now(),
      ),
    ).toBeNull();
    expect(
      estimateSlideRemainingSeconds(
        progress({
          slidesCompleted: 2,
          stage: "saving",
          startedAt: new Date().toISOString(),
        }),
        Date.now(),
      ),
    ).toBeNull();
  });
});
