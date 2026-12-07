/** Gemini batchEmbedContents accepts up to 100 inputs per request. */
export const EMBEDDING_BATCH_SIZE = 100;
/**
 * Gemini documents a per-request input budget of roughly 20,000 tokens, so a
 * batch of 100 long textbook chunks can be rejected before quota fallback can
 * help. Estimate tokens from characters (four characters per token) and split
 * by budget while keeping batches as close to the 50–100 target as possible.
 */
export const EMBEDDING_MAX_BATCH_TOKENS = 20_000;
const CHARS_PER_TOKEN = 4;

export function estimateEmbeddingTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / CHARS_PER_TOKEN));
}

/**
 * Groups texts into provider-safe batches without reordering them, so
 * embeddings still map one-to-one onto the parsed chunks.
 */
export function planEmbeddingBatches(
  texts: string[],
  maxBatchSize: number = EMBEDDING_BATCH_SIZE,
  maxBatchTokens: number = EMBEDDING_MAX_BATCH_TOKENS,
): string[][] {
  const batches: string[][] = [];
  let current: string[] = [];
  let currentTokens = 0;

  for (const text of texts) {
    const tokens = estimateEmbeddingTokens(text);
    const wouldOverflow =
      current.length > 0 &&
      (current.length >= maxBatchSize ||
        currentTokens + tokens > maxBatchTokens);

    if (wouldOverflow) {
      batches.push(current);
      current = [];
      currentTokens = 0;
    }

    current.push(text);
    currentTokens += tokens;
  }

  if (current.length > 0) {
    batches.push(current);
  }

  return batches;
}
