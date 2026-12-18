import { cosine } from "./pack";

export interface VectorEntry {
  chunkId: string;
  sourceId: string;
  /** Embedding model family; scores are only comparable within one provider. */
  provider: string;
  vector: ArrayLike<number>;
}

export interface RankedChunk {
  chunkId: string;
  /** Reciprocal-rank-fusion score; the ordering key. */
  fused: number;
  /** Best raw cosine across providers, for display and thresholds. */
  cosine: number;
}

/** Standard RRF constant: dampens the gap between the top ranks. */
const RRF_K = 60;

export interface RankOptions {
  topK: number;
  minScore: number;
}

/**
 * Ranks each embedding provider's chunks against that provider's own query
 * vector, then merges the per-provider lists with Reciprocal Rank Fusion.
 * Cosine values from different models sit on different scales, so only ranks
 * are combined across providers.
 */
export function rankByProvider(
  entries: VectorEntry[],
  queries: Record<string, ArrayLike<number> | undefined>,
  options: RankOptions,
): RankedChunk[] {
  const byProvider = new Map<string, Array<{ chunkId: string; cosine: number }>>();

  for (const entry of entries) {
    const query = queries[entry.provider];
    if (!query) continue;
    const score = cosine(query, entry.vector);
    if (score < options.minScore) continue;
    const list = byProvider.get(entry.provider) ?? [];
    list.push({ chunkId: entry.chunkId, cosine: score });
    byProvider.set(entry.provider, list);
  }

  const merged = new Map<string, RankedChunk>();
  for (const list of byProvider.values()) {
    list.sort((a, b) => b.cosine - a.cosine);
    list.forEach((item, index) => {
      const existing = merged.get(item.chunkId);
      const contribution = 1 / (RRF_K + index + 1);
      if (existing) {
        existing.fused += contribution;
        existing.cosine = Math.max(existing.cosine, item.cosine);
      } else {
        merged.set(item.chunkId, {
          chunkId: item.chunkId,
          fused: contribution,
          cosine: item.cosine,
        });
      }
    });
  }

  return [...merged.values()]
    .sort((a, b) => b.fused - a.fused || b.cosine - a.cosine)
    .slice(0, options.topK);
}
