import { describe, expect, it } from "vitest";
import { toSourceSummary } from "@/lib/projects/dto";
import {
  embeddingPercent,
  embeddingProviderLabel,
  estimateRemainingSeconds,
  formatRemainingSeconds,
  processingStageLabel,
  sourcePartsLabel,
} from "@/lib/projects/progress";

const EMBEDDING_STARTED_AT = "2026-01-01T00:00:00.000Z";

describe("source progress helpers", () => {
  it("computes the embedding percentage from real chunk counts", () => {
    expect(
      embeddingPercent({ chunksCompleted: 125, totalChunks: 500 }),
    ).toBe(25);
    expect(embeddingPercent({ chunksCompleted: 0, totalChunks: 0 })).toBeNull();
    expect(
      embeddingPercent({ chunksCompleted: 600, totalChunks: 500 }),
    ).toBe(100);
  });

  it("estimates remaining time from the observed average batch rate", () => {
    const source = {
      stage: "embedding" as const,
      chunksCompleted: 100,
      totalChunks: 400,
      embeddingStartedAt: EMBEDDING_STARTED_AT,
    };

    // 100 chunks took 40 seconds, so the remaining 300 need about 120 more.
    expect(
      estimateRemainingSeconds(
        source,
        Date.parse(EMBEDDING_STARTED_AT) + 40_000,
      ),
    ).toBe(120);
  });

  it("does not estimate before embedding starts or after it finishes", () => {
    expect(
      estimateRemainingSeconds(
        {
          stage: "parsing",
          chunksCompleted: 0,
          totalChunks: 400,
          embeddingStartedAt: null,
        },
        Date.now(),
      ),
    ).toBeNull();

    expect(
      estimateRemainingSeconds(
        {
          stage: "embedding",
          chunksCompleted: 400,
          totalChunks: 400,
          embeddingStartedAt: EMBEDDING_STARTED_AT,
        },
        Date.parse(EMBEDDING_STARTED_AT) + 40_000,
      ),
    ).toBeNull();
  });

  it("formats seconds and minutes for the remaining time", () => {
    expect(formatRemainingSeconds(42)).toBe("~42s remaining");
    expect(formatRemainingSeconds(150)).toBe("~2m 30s remaining");
    expect(formatRemainingSeconds(120)).toBe("~2m remaining");
  });

  it("labels each real processing stage", () => {
    expect(
      processingStageLabel({
        stage: "parsing",
        type: "pdf",
        chunksCompleted: 0,
        totalChunks: 0,
      }),
    ).toBe("Parsing document…");

    expect(
      processingStageLabel({
        stage: "parsing",
        type: "youtube",
        chunksCompleted: 0,
        totalChunks: 0,
      }),
    ).toBe("Fetching transcript…");

    expect(
      processingStageLabel({
        stage: "embedding",
        type: "pdf",
        chunksCompleted: 200,
        totalChunks: 600,
      }),
    ).toBe("Embedding chunks: 200 / 600 completed (400 remaining)");

    expect(
      processingStageLabel({
        stage: "saving",
        type: "pdf",
        chunksCompleted: 300,
        totalChunks: 600,
      }),
    ).toBe("Saving chunks: 300 / 600 stored");

    expect(
      processingStageLabel({
        stage: "saving",
        type: "pdf",
        chunksCompleted: 600,
        totalChunks: 600,
      }),
    ).toBe("Saving chunks: 600 / 600 stored");
  });

  it("adds the current part to a split PDF's processing label", () => {
    expect(
      processingStageLabel({
        stage: "parsing",
        type: "pdf",
        chunksCompleted: 0,
        totalChunks: 0,
        totalParts: 5,
        partsCompleted: 1,
      }),
    ).toBe("Parsing document… · Part 2 of 5");

    expect(
      processingStageLabel({
        stage: "embedding",
        type: "pdf",
        chunksCompleted: 10,
        totalChunks: 40,
        totalParts: 5,
        partsCompleted: 4,
      }),
    ).toBe(
      "Embedding chunks: 10 / 40 completed (30 remaining) · Part 5 of 5",
    );
  });

  it("reports completed parts for ready and failed split sources", () => {
    expect(sourcePartsLabel({ totalParts: 5, partsCompleted: 5 })).toBe(
      "5 of 5 parts",
    );
    expect(sourcePartsLabel({ totalParts: 5, partsCompleted: 2 })).toBe(
      "2 of 5 parts",
    );
    expect(sourcePartsLabel({ totalParts: 1, partsCompleted: 1 })).toBeNull();
    expect(sourcePartsLabel({ totalParts: 0, partsCompleted: 0 })).toBeNull();
  });

  it("labels embedding providers", () => {
    expect(embeddingProviderLabel("gemini")).toBe("Gemini");
    expect(embeddingProviderLabel("nvidia")).toBe("NVIDIA NIM");
    expect(embeddingProviderLabel("mixed")).toBe("Gemini + NVIDIA NIM");
    expect(embeddingProviderLabel(null)).toBeNull();
  });
});

describe("toSourceSummary progress fields", () => {
  it("reads real progress metadata from Firestore source data", () => {
    const summary = toSourceSummary("source-1", {
      type: "pdf",
      name: "Manual of Microbiology",
      status: "processing",
      stage: "embedding",
      progress: 25,
      chunkCount: 0,
      url: null,
      fileName: "manual.pdf",
      error: null,
      chunksCompleted: 100,
      totalChunks: 400,
      totalParts: 5,
      partsCompleted: 2,
      startedAt: new Date("2026-01-01T00:00:00Z"),
      embeddingStartedAt: new Date("2026-01-01T00:00:10Z"),
      embeddingProvider: "nvidia",
      createdAt: new Date("2026-01-01T00:00:00Z"),
      updatedAt: new Date("2026-01-01T00:00:20Z"),
    });

    expect(summary.stage).toBe("embedding");
    expect(summary.chunksCompleted).toBe(100);
    expect(summary.totalChunks).toBe(400);
    expect(summary.startedAt).toBe("2026-01-01T00:00:00.000Z");
    expect(summary.embeddingStartedAt).toBe("2026-01-01T00:00:10.000Z");
    expect(summary.embeddingProvider).toBe("nvidia");
    expect(summary.totalParts).toBe(5);
    expect(summary.partsCompleted).toBe(2);
  });

  it("drops unknown stage and provider values instead of inventing them", () => {
    const summary = toSourceSummary("source-1", {
      type: "pdf",
      name: "Legacy source",
      status: "ready",
      stage: "not-a-stage",
      embeddingProvider: "not-a-provider",
      chunkCount: 12,
    });

    expect(summary.stage).toBeNull();
    expect(summary.embeddingProvider).toBeNull();
    expect(summary.chunksCompleted).toBe(0);
    expect(summary.totalChunks).toBe(0);
    expect(summary.startedAt).toBeNull();
    expect(summary.totalParts).toBe(0);
    expect(summary.partsCompleted).toBe(0);
  });
});
