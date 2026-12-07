export type ProjectSummary = {
  id: string;
  title: string;
  subject: string;
  durationMinutes: number;
  createdAt: string;
  updatedAt: string;
};

export type SourceType = "pdf" | "docx" | "pptx" | "youtube" | "article";

export type SourceStatus = "queued" | "processing" | "ready" | "failed";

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
  createdAt: string;
  updatedAt: string;
};
