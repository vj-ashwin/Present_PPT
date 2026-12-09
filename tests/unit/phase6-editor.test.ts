import { describe, expect, it } from "vitest";
import {
  SlideOutlineSchema,
  repairOutline,
  type Citation,
  type SlideOutline,
} from "@/lib/validation/outline-schema";
import {
  citationKey,
  locationMatchScore,
  reconcileCitations,
  selectPassagesForCitations,
  type CitationChunk,
} from "@/lib/retrieval/citations";
import { mergeRegeneratedSlide } from "@/lib/generation/slide-merge";

const baseSlide: SlideOutline = {
  id: "slide-1",
  order: 2,
  title: "Action potentials",
  layoutType: "Definition",
  keyPoints: ["Resting potential", "Depolarisation"],
  notes: "Remind students about ion channels.",
  sourceCitations: [],
  estimatedMinutes: 4,
};

const pageCitation: Citation = {
  sourceId: "source-1",
  location: { kind: "page", page: 10 },
  headingPath: ["Chapter 1", "Neurons"],
};

const chunks: CitationChunk[] = [
  {
    chunkId: "chunk-a",
    sourceId: "source-1",
    location: { kind: "page", page: 10 },
    headingPath: ["Chapter 1", "Neurons"],
    text: "Neurons transmit electrical signals.",
  },
  {
    chunkId: "chunk-b",
    sourceId: "source-1",
    location: { kind: "page", page: 10 },
    headingPath: ["Chapter 2", "Muscles"],
    text: "Muscle fibres contract.",
  },
  {
    chunkId: "chunk-c",
    sourceId: "source-2",
    location: { kind: "page", page: 10 },
    headingPath: ["Chapter 1", "Neurons"],
    text: "A different source.",
  },
];

describe("Phase 6 - editor data layer", () => {
  describe("speaker notes schema", () => {
    it("accepts and trims notes", () => {
      const parsed = SlideOutlineSchema.parse({
        ...baseSlide,
        notes: "  Explain the refractory period.  ",
      });
      expect(parsed.notes).toBe("Explain the refractory period.");
    });

    it("keeps notes through repairOutline", () => {
      const repaired = repairOutline({
        title: "Lecture",
        learningObjectives: [],
        slides: [{ ...baseSlide, notes: "  Keep this explanation.  " }],
      }) as { slides: Array<Record<string, unknown>> };

      expect(repaired.slides[0].notes).toBe("Keep this explanation.");
    });

    it("rejects notes longer than 4000 characters", () => {
      const result = SlideOutlineSchema.safeParse({
        ...baseSlide,
        notes: "x".repeat(4001),
      });
      expect(result.success).toBe(false);
    });
  });

  describe("citation passage matching", () => {
    it("scores exact and nearby pages", () => {
      expect(
        locationMatchScore(
          { kind: "page", page: 10 },
          { kind: "page", page: 10 },
        ),
      ).toBe(100);
      expect(
        locationMatchScore(
          { kind: "page", page: 11 },
          { kind: "page", page: 10 },
        ),
      ).toBe(40);
      expect(
        locationMatchScore(
          { kind: "page", page: 13 },
          { kind: "page", page: 10 },
        ),
      ).toBe(0);
    });

    it("scores timestamps within the tolerance window", () => {
      expect(
        locationMatchScore(
          { kind: "timestamp", seconds: 110 },
          { kind: "timestamp", seconds: 100 },
        ),
      ).toBe(40);
      expect(
        locationMatchScore(
          { kind: "timestamp", seconds: 131 },
          { kind: "timestamp", seconds: 100 },
        ),
      ).toBe(0);
    });

    it("normalizes trailing slashes in article URLs", () => {
      expect(
        locationMatchScore(
          { kind: "url", url: "https://example.com/article/" },
          { kind: "url", url: "https://example.com/article" },
        ),
      ).toBe(100);
    });

    it("picks the chunk with the matching source and heading", () => {
      const matches = selectPassagesForCitations([pageCitation], chunks);

      expect(matches).toHaveLength(1);
      expect(matches[0].chunk.chunkId).toBe("chunk-a");
      expect(matches[0].chunk.sourceId).toBe("source-1");
    });

    it("never returns a chunk from another source", () => {
      const matches = selectPassagesForCitations(
        [{ ...pageCitation, sourceId: "source-3" }],
        chunks,
      );
      expect(matches).toEqual([]);
    });

    it("reconciles a nearby citation to the stored exact location", () => {
      const nearby: Citation = {
        ...pageCitation,
        location: { kind: "page", page: 11 },
      };

      const reconciled = reconcileCitations([nearby], chunks);

      expect(reconciled).toHaveLength(1);
      expect(reconciled[0].sourceId).toBe("source-1");
      expect(reconciled[0].location).toEqual({ kind: "page", page: 10 });
    });

    it("falls back to retrieved chunks when the model invents citations", () => {
      const invented: Citation = {
        sourceId: "missing-source",
        location: { kind: "page", page: 1 },
        headingPath: [],
      };

      const reconciled = reconcileCitations([invented], chunks);

      expect(reconciled.length).toBeGreaterThan(0);
      expect(reconciled.every((citation) => citation.sourceId !== "missing-source")).toBe(
        true,
      );
    });

    it("falls back to existing slide citations when no chunks are available", () => {
      const reconciled = reconcileCitations([], [], [pageCitation]);

      expect(reconciled).toEqual([pageCitation]);
    });

    it("deduplicates citations by source and location", () => {
      const reconciled = reconcileCitations(
        [pageCitation, pageCitation],
        chunks,
      );

      expect(reconciled).toHaveLength(1);
      expect(citationKey(reconciled[0])).toBe(citationKey(pageCitation));
    });
  });

  describe("regenerated slide merge", () => {
    it("keeps identity, order, visuals, and fallback notes", () => {
      const original: SlideOutline = {
        ...baseSlide,
        suggestedVisual: "Diagram of a neuron",
        image: {
          title: "Neuron",
          url: "https://example.com/neuron.png",
          thumbnailUrl: "https://example.com/neuron-thumb.png",
          license: "CC BY 4.0",
          attribution: "Example",
        },
        mermaidDiagram: {
          type: "flowchart",
          code: "flowchart TD\n  A --> B",
        },
      };

      const merged = mergeRegeneratedSlide(
        original,
        {
          title: "Neuron signalling",
          layoutType: "WorkedExample",
          keyPoints: ["Signal travels"],
          sourceCitations: [pageCitation],
          estimatedMinutes: 5,
        },
        [pageCitation],
      );

      expect(merged.id).toBe(original.id);
      expect(merged.order).toBe(original.order);
      expect(merged.title).toBe("Neuron signalling");
      expect(merged.image).toEqual(original.image);
      expect(merged.mermaidDiagram).toEqual(original.mermaidDiagram);
      expect(merged.notes).toBe(original.notes);
      expect(merged.suggestedVisual).toBe(original.suggestedVisual);
      expect(merged.sourceCitations).toEqual([pageCitation]);
    });

    it("uses new notes when the model supplies them", () => {
      const merged = mergeRegeneratedSlide(
        baseSlide,
        {
          title: "Neuron signalling",
          layoutType: "Summary",
          keyPoints: ["Signal travels"],
          notes: "New explanation.",
          sourceCitations: [],
          estimatedMinutes: 2,
        },
        [],
      );

      expect(merged.notes).toBe("New explanation.");
    });
  });
});
