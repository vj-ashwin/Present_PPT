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

export type SlideGenerationStage =
  | "generating"
  | "saving"
  | "completed"
  | "failed";

export interface SlideGenerationProgress {
  stage: SlideGenerationStage;
  slidesCompleted: number;
  totalSlides: number;
  currentBatch: number;
  totalBatches: number;
  startedAt: string | null;
  updatedAt: string | null;
  error: string | null;
}

export interface SlideGenerationProgressUpdate {
  stage: Extract<SlideGenerationStage, "generating" | "saving">;
  slidesCompleted: number;
  totalSlides: number;
  currentBatch: number;
  totalBatches: number;
}

export function slideGenerationPercent(
  progress: Pick<SlideGenerationProgress, "stage" | "slidesCompleted" | "totalSlides">,
): number | null {
  if (progress.totalSlides <= 0) return null;
  if (progress.stage === "completed") return 100;

  const percent = Math.round(
    (progress.slidesCompleted / progress.totalSlides) * 100,
  );
  return Math.min(100, Math.max(0, percent));
}

export function slideGenerationLabel(
  progress: Pick<
    SlideGenerationProgress,
    "slidesCompleted" | "totalSlides"
  >,
): string {
  const completed = Math.min(progress.slidesCompleted, progress.totalSlides);
  const remaining = Math.max(0, progress.totalSlides - completed);
  return `Generating slides: ${completed} / ${progress.totalSlides} completed (${remaining} remaining)`;
}

/**
 * Estimates remaining slide-generation time from the observed per-slide rate
 * since generation started. Batches update two inputs at a time, so the UI also
 * ticks a clock to keep the estimate counting down between polls.
 */
export function estimateSlideRemainingSeconds(
  progress: Pick<
    SlideGenerationProgress,
    "stage" | "slidesCompleted" | "totalSlides" | "startedAt"
  >,
  nowMs: number,
): number | null {
  if (progress.stage !== "generating") return null;
  if (progress.slidesCompleted <= 0) return null;
  if (progress.totalSlides <= progress.slidesCompleted) return null;
  if (!progress.startedAt) return null;

  const startedAtMs = Date.parse(progress.startedAt);
  if (!Number.isFinite(startedAtMs)) return null;

  const elapsedMs = nowMs - startedAtMs;
  if (elapsedMs <= 0) return null;

  const millisecondsPerSlide = elapsedMs / progress.slidesCompleted;
  const remainingSlides = progress.totalSlides - progress.slidesCompleted;

  return Math.max(
    1,
    Math.ceil((millisecondsPerSlide * remainingSlides) / 1000),
  );
}

export function processingStageLabel(
  source: Pick<
    SourceSummary,
    "stage" | "type" | "chunksCompleted" | "totalChunks"
  > &
    Partial<Pick<SourceSummary, "totalParts" | "partsCompleted">>,
): string {
  const partSuffix = sourcePartSuffix(source);

  if (source.stage === "parsing") {
    if (source.type === "youtube") return "Fetching transcript…";
    if (source.type === "article") return "Extracting article…";
    return `Parsing document…${partSuffix}`;
  }

  if (source.stage === "embedding") {
    if (source.totalChunks <= 0) {
      return `Preparing chunks for embedding…${partSuffix}`;
    }

    const completed = Math.min(source.chunksCompleted, source.totalChunks);
    const remaining = Math.max(0, source.totalChunks - completed);

    return `Embedding chunks: ${completed} / ${source.totalChunks} completed (${remaining} remaining)${partSuffix}`;
  }

  if (source.stage === "saving") {
    if (source.totalChunks <= 0) {
      return `Saving chunks…${partSuffix}`;
    }

    const completed = Math.min(source.chunksCompleted, source.totalChunks);
    return `Saving chunks: ${completed} / ${source.totalChunks} stored${partSuffix}`;
  }

  return `Processing on the server…${partSuffix}`;
}

function sourcePartSuffix(
  source: Partial<Pick<SourceSummary, "totalParts" | "partsCompleted">>,
): string {
  const totalParts = source.totalParts ?? 0;
  if (totalParts <= 1) return "";

  const completed = Math.min(
    Math.max(source.partsCompleted ?? 0, 0),
    totalParts,
  );
  const currentPart = Math.min(completed + 1, totalParts);

  return ` · Part ${currentPart} of ${totalParts}`;
}

/** Ready/failed sources show how many parts of the book were ingested. */
export function sourcePartsLabel(
  source: Pick<SourceSummary, "totalParts" | "partsCompleted">,
): string | null {
  if (source.totalParts <= 1) return null;

  const completed = Math.min(
    Math.max(source.partsCompleted, 0),
    source.totalParts,
  );
  return `${completed} of ${source.totalParts} parts`;
}

export function embeddingProviderLabel(
  provider: SourceEmbeddingProvider | null,
): string | null {
  if (provider === "gemini") return "Gemini";
  if (provider === "nvidia") return "NVIDIA NIM";
  if (provider === "mixed") return "Gemini + NVIDIA NIM";
  return null;
}
