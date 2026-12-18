import type { SourceSummary, SourceType } from "@/lib/projects/types";
import { formatRemainingSeconds } from "@/lib/projects/progress";


export const FILE_TYPES: Record<string, Extract<SourceType, "pdf" | "docx" | "pptx">> = {
  pdf: "pdf",
  docx: "docx",
  pptx: "pptx",
};

export const SOURCE_TYPE_LABELS: Record<SourceType, string> = {
  pdf: "PDF",
  docx: "DOCX",
  pptx: "PPTX",
  youtube: "YouTube",
  article: "Article",
};

export const FILE_MIME_TYPES: Record<FileSourceType, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

export type FileSourceType = Extract<SourceType, "pdf" | "docx" | "pptx">;
export type UploadStage =
  | "waiting"
  | "splitting"
  | "uploading"
  | "finalizing"
  | "done"
  | "failed";

export interface UploadQueueItem {
  id: string;
  fileName: string;
  fileSize: number;
  type: FileSourceType | null;
  fileIndex: number;
  fileCount: number;
  stage: UploadStage;
  totalParts: number | null;
  partsCompleted: number;
  startedAt: number | null;
  error: string | null;
}

export function fileSourceType(file: File): FileSourceType | null {
  const extension = file.name.toLowerCase().split(".").pop() ?? "";
  return FILE_TYPES[extension] ?? null;
}

export function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Blob accepts only ArrayBuffer-backed views; splitter bytes are generic. */
export function bytesToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function isActiveUploadStage(stage: UploadStage): boolean {
  return (
    stage === "waiting" ||
    stage === "splitting" ||
    stage === "uploading" ||
    stage === "finalizing"
  );
}

export function uploadRemainingSeconds(
  item: UploadQueueItem,
  nowMs: number,
): number | null {
  if (!item.startedAt || !item.totalParts || item.totalParts <= 1) return null;
  if (item.partsCompleted <= 0 || item.partsCompleted >= item.totalParts) {
    return null;
  }

  const elapsedMs = nowMs - item.startedAt;
  if (elapsedMs <= 0) return null;

  const millisecondsPerPart = elapsedMs / item.partsCompleted;
  const remainingParts = item.totalParts - item.partsCompleted;

  return Math.max(
    1,
    Math.ceil((millisecondsPerPart * remainingParts) / 1000),
  );
}

export function uploadStatusText(item: UploadQueueItem, nowMs: number): string {
  const fileLabel = `File ${item.fileIndex} of ${item.fileCount}`;

  if (item.stage === "waiting") {
    return `${fileLabel} • Waiting in queue`;
  }

  if (item.stage === "splitting") {
    const typeLabel = item.type ? SOURCE_TYPE_LABELS[item.type] : "File";
    return `${fileLabel} • Splitting ${typeLabel} in the browser…`;
  }

  if (item.stage === "uploading") {
    const partLabel =
      item.totalParts && item.totalParts > 1
        ? `Part ${Math.min(item.partsCompleted + 1, item.totalParts)} of ${item.totalParts}`
        : "Uploading document…";
    const remainingSeconds = uploadRemainingSeconds(item, nowMs);
    return [
      fileLabel,
      partLabel,
      remainingSeconds !== null
        ? formatRemainingSeconds(remainingSeconds)
        : null,
    ]
      .filter(Boolean)
      .join(" • ");
  }

  if (item.stage === "finalizing") {
    return `${fileLabel} • Finalizing source…`;
  }

  if (item.stage === "done") {
    return `${fileLabel} • Added to project`;
  }

  return `${fileLabel} • Upload failed`;
}

export function isSourceBody(value: unknown): value is { source: SourceSummary } {
  if (!value || typeof value !== "object" || !("source" in value)) {
    return false;
  }
  const source = (value as { source?: unknown }).source;
  return (
    !!source &&
    typeof source === "object" &&
    "id" in source &&
    typeof source.id === "string"
  );
}
