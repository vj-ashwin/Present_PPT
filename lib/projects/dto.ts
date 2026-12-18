import { SlideThemeSchema } from "@/lib/validation/theme-schema";
import type {
  ProjectSummary,
  SourceEmbeddingProvider,
  SourceStage,
  SourceSummary,
  SourceType,
} from "./types";

export function toIsoString(value: unknown): string {
  if (value && typeof value === "object" && "toDate" in value) {
    const toDate = (value as { toDate?: unknown }).toDate;
    if (typeof toDate === "function") {
      return (toDate as () => Date).call(value).toISOString();
    }
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (typeof value === "string") {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }

  return new Date(0).toISOString();
}

export function toNullableIsoString(value: unknown): string | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  const iso = toIsoString(value);
  return iso === new Date(0).toISOString() ? null : iso;
}

const SOURCE_STAGES = new Set<SourceStage>(["parsing", "embedding", "saving"]);
const EMBEDDING_PROVIDERS = new Set<SourceEmbeddingProvider>([
  "gemini",
  "nvidia",
  "mixed",
]);

export function toProjectSummary(
  id: string,
  data: Record<string, unknown>,
): ProjectSummary {
  const parsedTheme = SlideThemeSchema.safeParse(data.customSlideTheme);

  return {
    id,
    title: typeof data.title === "string" ? data.title : "Untitled project",
    subject: typeof data.subject === "string" ? data.subject : "",
    durationMinutes:
      typeof data.durationMinutes === "number" ? data.durationMinutes : 0,
    slideThemeId:
      typeof data.slideThemeId === "string" ? data.slideThemeId : null,
    customSlideTheme: parsedTheme.success ? parsedTheme.data : null,
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt ?? data.createdAt),
  };
}

const SOURCE_TYPES = new Set<SourceType>(["pdf", "docx", "pptx", "youtube", "article"]);

export function toSourceSummary(
  id: string,
  data: Record<string, unknown>,
): SourceSummary {
  const rawType = typeof data.type === "string" ? data.type : "pdf";
  const type = SOURCE_TYPES.has(rawType as SourceType)
    ? (rawType as SourceType)
    : "pdf";
  const rawStatus =
    data.status === "queued" ||
    data.status === "processing" ||
    data.status === "ready" ||
    data.status === "failed"
      ? data.status
      : "failed";
  const rawStage = typeof data.stage === "string" ? data.stage : null;
  const stage =
    rawStage && SOURCE_STAGES.has(rawStage as SourceStage)
      ? (rawStage as SourceStage)
      : null;
  const rawProvider =
    typeof data.embeddingProvider === "string" ? data.embeddingProvider : null;
  const embeddingProvider =
    rawProvider &&
    EMBEDDING_PROVIDERS.has(rawProvider as SourceEmbeddingProvider)
      ? (rawProvider as SourceEmbeddingProvider)
      : null;

  return {
    id,
    type,
    name: typeof data.name === "string" ? data.name : "Untitled source",
    status: rawStatus,
    progress: typeof data.progress === "number" ? data.progress : 0,
    chunkCount: typeof data.chunkCount === "number" ? data.chunkCount : 0,
    url: typeof data.url === "string" ? data.url : null,
    fileName: typeof data.fileName === "string" ? data.fileName : null,
    error: typeof data.error === "string" ? data.error : null,
    stage,
    chunksCompleted:
      typeof data.chunksCompleted === "number" ? data.chunksCompleted : 0,
    totalChunks: typeof data.totalChunks === "number" ? data.totalChunks : 0,
    startedAt: toNullableIsoString(data.startedAt),
    embeddingStartedAt: toNullableIsoString(data.embeddingStartedAt),
    embeddingProvider,
    totalParts: typeof data.totalParts === "number" ? data.totalParts : 0,
    partsCompleted:
      typeof data.partsCompleted === "number" ? data.partsCompleted : 0,
    fileHash: typeof data.fileHash === "string" ? data.fileHash : null,
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt ?? data.createdAt),
  };
}
