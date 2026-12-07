import type {
  SourceEmbeddingProvider,
  SourceSummary,
} from "./types";

/**
 * Real percentage of chunks embedded. Returns null when the total is not known
 * yet, so the UI never invents a number before parsing finishes.
 */
export function embeddingPercent(
  source: Pick<SourceSummary, "chunksCompleted" | "totalChunks">,
): number | null {
  if (source.totalChunks <= 0) return null;
  const percent = Math.round(
    (source.chunksCompleted / source.totalChunks) * 100,
  );
  return Math.min(100, Math.max(0, percent));
}

/**
 * Estimates remaining embedding time from the observed per-chunk rate since
 * embedding started. Poll updates refresh the inputs; the caller also ticks a
 * clock so the estimate counts down between polls.
 */
export function estimateRemainingSeconds(
  source: Pick<
    SourceSummary,
    "stage" | "chunksCompleted" | "totalChunks" | "embeddingStartedAt"
  >,
  nowMs: number,
): number | null {
  if (source.stage !== "embedding") return null;
  if (source.chunksCompleted <= 0) return null;
  if (source.totalChunks <= source.chunksCompleted) return null;
  if (!source.embeddingStartedAt) return null;

  const startedAtMs = Date.parse(source.embeddingStartedAt);
  if (!Number.isFinite(startedAtMs)) return null;

  const elapsedMs = nowMs - startedAtMs;
  if (elapsedMs <= 0) return null;

  const millisecondsPerChunk = elapsedMs / source.chunksCompleted;
  const remainingChunks = source.totalChunks - source.chunksCompleted;

  return Math.max(1, Math.ceil((millisecondsPerChunk * remainingChunks) / 1000));
}

export function formatRemainingSeconds(seconds: number): string {
  if (seconds < 60) {
    return `~${seconds}s remaining`;
  }

  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;

  return remainder === 0
    ? `~${minutes}m remaining`
    : `~${minutes}m ${remainder}s remaining`;
}

export function processingStageLabel(
  source: Pick<
    SourceSummary,
    "stage" | "type" | "chunksCompleted" | "totalChunks"
  >,
): string {
  if (source.stage === "parsing") {
    if (source.type === "youtube") return "Fetching transcript…";
    if (source.type === "article") return "Extracting article…";
    return "Parsing document…";
  }

  if (source.stage === "embedding") {
    if (source.totalChunks <= 0) {
      return "Preparing chunks for embedding…";
    }

    const completed = Math.min(source.chunksCompleted, source.totalChunks);
    const remaining = Math.max(0, source.totalChunks - completed);

    return `Embedding chunks: ${completed} / ${source.totalChunks} completed (${remaining} remaining)`;
  }

  if (source.stage === "saving") {
    if (source.totalChunks <= 0) {
      return "Saving chunks…";
    }

    const completed = Math.min(source.chunksCompleted, source.totalChunks);
    return `Saving chunks: ${completed} / ${source.totalChunks} stored`;
  }

  return "Processing on the server…";
}

export function embeddingProviderLabel(
  provider: SourceEmbeddingProvider | null,
): string | null {
  if (provider === "gemini") return "Gemini";
  if (provider === "nvidia") return "NVIDIA NIM";
  if (provider === "mixed") return "Gemini + NVIDIA NIM";
  return null;
}
