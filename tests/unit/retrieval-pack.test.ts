import { describe, expect, it } from "vitest";
import { packVectors, unpackVectors, vectorsPerPack } from "@/lib/retrieval/pack";
import { rankByProvider } from "@/lib/retrieval/ranking";

describe("packed vectors", () => {
  it("round-trips float32 vectors", () => {
    const vectors = [
      [0.25, -0.5, 1],
      [2, 0, -1.5],
    ];
    const out = unpackVectors(packVectors(vectors), 3, 2);
    expect(Array.from(out[0])).toEqual(vectors[0]);
    expect(Array.from(out[1])).toEqual(vectors[1]);
  });

  it("rejects mismatched lengths", () => {
    expect(() => unpackVectors(new Uint8Array(8), 3, 1)).toThrow();
    expect(() => packVectors([[1, 2], [1]])).toThrow();
  });

  it("keeps packs under the document limit", () => {
    expect(vectorsPerPack(768) * 768 * 4).toBeLessThan(1_000_000);
  });
});

describe("rankByProvider", () => {
  it("fuses per-provider ranks instead of raw cosine", () => {
    const entries = [
      { chunkId: "g1", sourceId: "s", provider: "gemini", vector: [1, 0] },
      { chunkId: "g2", sourceId: "s", provider: "gemini", vector: [0.6, 0.8] },
      { chunkId: "n1", sourceId: "t", provider: "nvidia", vector: [1, 0] },
    ];
    const ranked = rankByProvider(
      entries,
      { gemini: [1, 0], nvidia: [1, 0] },
      { topK: 3, minScore: 0.1 },
    );
    expect(ranked.map((r) => r.chunkId).slice(0, 2).sort()).toEqual(["g1", "n1"]);
    expect(ranked[2].chunkId).toBe("g2");
  });

  it("skips providers without a query vector and applies minScore", () => {
    const entries = [
      { chunkId: "a", sourceId: "s", provider: "gemini", vector: [0, 1] },
      { chunkId: "b", sourceId: "s", provider: "nvidia", vector: [1, 0] },
    ];
    expect(
      rankByProvider(entries, { nvidia: [1, 0] }, { topK: 5, minScore: 0.5 }).map((r) => r.chunkId),
    ).toEqual(["b"]);
  });
});
