import type { ProjectSummary, SourceSummary, SourceType } from "./types";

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

export function toProjectSummary(
  id: string,
  data: Record<string, unknown>,
): ProjectSummary {
  return {
    id,
    title: typeof data.title === "string" ? data.title : "Untitled project",
    subject: typeof data.subject === "string" ? data.subject : "",
    durationMinutes:
      typeof data.durationMinutes === "number" ? data.durationMinutes : 0,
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
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt ?? data.createdAt),
  };
}
