import type { SlideTheme } from "@/lib/validation/theme-schema";

export type ProjectSummary = {
  id: string;
  title: string;
  subject: string;
  durationMinutes: number;
  slideThemeId: string | null;
  customSlideTheme: SlideTheme | null;
  createdAt: string;
  updatedAt: string;
};

export type SourceType = "pdf" | "docx" | "pptx" | "youtube" | "article";

export type SourceStatus = "queued" | "processing" | "ready" | "failed";

export type SourceStage = "parsing" | "embedding" | "saving";

export type EmbeddingProvider = "gemini" | "nvidia";

export type SourceEmbeddingProvider = EmbeddingProvider | "mixed";

export type SourceSummary = {
  id: string;
  type: SourceType;
  name: string;
  status: SourceStatus;
  progress: number;
  chunkCount: number;
  url: string | null;
  fileName: string | null;
  error: string | null;
  stage: SourceStage | null;
  chunksCompleted: number;
  totalChunks: number;
  startedAt: string | null;
  embeddingStartedAt: string | null;
  embeddingProvider: SourceEmbeddingProvider | null;
  totalParts: number;
  partsCompleted: number;
  fileHash: string | null;
  createdAt: string;
  updatedAt: string;
};
