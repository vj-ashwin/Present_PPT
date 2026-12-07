import { describe, expect, it } from "vitest";
import {
  EMBEDDING_BATCH_SIZE,
  EMBEDDING_MAX_BATCH_TOKENS,
  estimateEmbeddingTokens,
  planEmbeddingBatches,
} from "@/lib/retrieval/batching";

describe("estimateEmbeddingTokens", () => {
  it("uses four characters per token with a floor of one", () => {
    expect(estimateEmbeddingTokens("")).toBe(1);
    expect(estimateEmbeddingTokens("abcd")).toBe(1);
    expect(estimateEmbeddingTokens("abcde")).toBe(2);
    expect(estimateEmbeddingTokens("a".repeat(6000))).toBe(1500);
  });
});

describe("planEmbeddingBatches", () => {
  it("returns no batches for no texts", () => {
    expect(planEmbeddingBatches([])).toEqual([]);
  });

  it("keeps short chunks in batches of at most 100", () => {
    const texts = Array.from({ length: 240 }, () => "short chunk");
    const batches = planEmbeddingBatches(texts);

    expect(batches.map((batch) => batch.length)).toEqual([100, 100, 40]);
    expect(batches.flat()).toEqual(texts);
  });

  it("splits before exceeding the per-request token budget", () => {
    // 6000 characters is about 1500 tokens, so 13 chunks fit under 20k and
    // the 14th must start a new batch even though the count limit is 100.
    const texts = Array.from({ length: 20 }, () => "a".repeat(6000));
    const batches = planEmbeddingBatches(texts);

    expect(batches.map((batch) => batch.length)).toEqual([13, 7]);
    for (const batch of batches) {
      const tokens = batch.reduce(
        (total, text) => total + estimateEmbeddingTokens(text),
        0,
      );
      expect(tokens).toBeLessThanOrEqual(EMBEDDING_MAX_BATCH_TOKENS);
    }
  });

  it("keeps a single oversized text in its own batch", () => {
    const oversized = "a".repeat(EMBEDDING_MAX_BATCH_TOKENS * 4);
    const batches = planEmbeddingBatches([oversized, "small"]);

    expect(batches).toEqual([[oversized], ["small"]]);
  });

  it("preserves input order across batch boundaries", () => {
    const texts = Array.from({ length: 130 }, (_, index) => `chunk ${index}`);
    const batches = planEmbeddingBatches(texts);

    expect(batches.flat()).toEqual(texts);
    expect(batches).toHaveLength(2);
    expect(batches[0]).toHaveLength(EMBEDDING_BATCH_SIZE);
  });
});
