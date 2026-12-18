/**
 * Packed vector storage. A source's embeddings are stored together as raw
 * little-endian Float32 bytes in a handful of documents instead of one array
 * per chunk, so a search reads a few documents rather than every chunk.
 * Pure helpers: no server-only imports, safe in tests.
 */

/** Stay well under Firestore's 1 MiB document limit. */
export const PACK_MAX_BYTES = 700_000;

export function vectorsPerPack(dimensions: number): number {
  return Math.max(1, Math.floor(PACK_MAX_BYTES / (dimensions * 4)));
}

export function packVectors(vectors: number[][]): Buffer {
  const dimensions = vectors[0]?.length ?? 0;
  const view = new Float32Array(vectors.length * dimensions);
  vectors.forEach((vector, row) => {
    if (vector.length !== dimensions) {
      throw new Error("All vectors in a pack must have the same dimensions.");
    }
    view.set(vector, row * dimensions);
  });
  return Buffer.from(view.buffer, view.byteOffset, view.byteLength);
}

export function unpackVectors(
  data: Uint8Array,
  dimensions: number,
  count: number,
): Float32Array[] {
  if (dimensions <= 0 || data.byteLength !== count * dimensions * 4) {
    throw new Error("Packed embedding data does not match its dimensions.");
  }
  // Copy into an aligned buffer: Node Buffers can sit at odd byte offsets.
  const aligned = new Uint8Array(data.byteLength);
  aligned.set(data);
  const floats = new Float32Array(aligned.buffer);
  return Array.from({ length: count }, (_, row) =>
    floats.subarray(row * dimensions, (row + 1) * dimensions),
  );
}

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
