// Normalized chunk shape shared by all adapters
export interface NormalizedChunk {
  text: string;
  sourceId: string;
  location:
    | { kind: "page"; page: number }
    | { kind: "timestamp"; seconds: number }
    | { kind: "url"; url: string };
  headingPath: string[];
}

// Source adapter interface — every adapter implements this
export interface SourceAdapter {
  canHandle(input: SourceInput): boolean;
  ingest(input: SourceInput): Promise<NormalizedChunk[]>;
  getMetadata(): SourceMetadata;
}

// Source input type union — all supported source types
export type SourceInput =
  | { type: "pdf"; file: File; pageOffset?: number }
  | { type: "docx"; file: File }
  | { type: "pptx"; file: File; pageOffset?: number }
  | { type: "youtube"; url: string }
  | { type: "article"; url: string };

// Source metadata shape
export interface SourceMetadata {
  status: SourceStatus;
  error?: string;
  addedAt: number;
  updatedAt: number;
}

// Source status type
export type SourceStatus = "queued" | "processing" | "ready" | "failed";

// Status helper exports
export const SOURCE_STATUS = {
  QUEUED: "queued" as SourceStatus,
  PROCESSING: "processing" as SourceStatus,
  READY: "ready" as SourceStatus,
  FAILED: "failed" as SourceStatus,
};

// Type guard functions for SourceInput narrowing
export function isPdfInput(input: SourceInput): input is { type: "pdf"; file: File } {
  return input.type === "pdf";
}

export function isDocxInput(input: SourceInput): input is { type: "docx"; file: File } {
  return input.type === "docx";
}

export function isPptxInput(input: SourceInput): input is { type: "pptx"; file: File } {
  return input.type === "pptx";
}

export function isYoutubeInput(input: SourceInput): input is { type: "youtube"; url: string } {
  return input.type === "youtube";
}

export function isArticleInput(input: SourceInput): input is { type: "article"; url: string } {
  return input.type === "article";
}