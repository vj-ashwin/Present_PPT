import "server-only";

import type { ZodError } from "zod";
import type { SourceEmbeddingProvider, SourceType } from "@/lib/projects/types";

export type RouteContext = {
  params: Promise<{ projectId: string }>;
};

export const SOURCE_TYPES = new Set<SourceType>([
  "pdf",
  "docx",
  "pptx",
  "youtube",
  "article",
]);

const EMBEDDING_PROVIDERS = new Set<SourceEmbeddingProvider>([
  "gemini",
  "nvidia",
  "mixed",
]);

export type FilePartMeta = {
  partIndex: number;
  pageOffset?: number;
};

const FILE_SOURCE_TYPES = new Set<SourceType>(["pdf", "docx", "pptx"]);

export function isFileSourceType(
  type: SourceType,
): type is "pdf" | "docx" | "pptx" {
  return FILE_SOURCE_TYPES.has(type);
}

export function sourceTypeLabel(type: SourceType): string {
  if (type === "docx") return "DOCX";
  if (type === "pptx") return "PPTX";
  if (type === "pdf") return "PDF";
  return "Source";
}

export function fileType(name: string): SourceType | null {
  const extension = name.toLowerCase().split(".").pop();
  if (extension === "pdf") return "pdf";
  if (extension === "docx") return "docx";
  if (extension === "pptx") return "pptx";
  return null;
}

function youTubeName(url: string): string {
  const parsed = new URL(url);
  if (parsed.hostname === "youtu.be") {
    return `YouTube video ${parsed.pathname.slice(1)}`;
  }
  return `YouTube video ${parsed.searchParams.get("v") ?? ""}`.trim();
}

export function initialSourceName(
  type: SourceType,
  url: string | null,
): string {
  if (type === "youtube" && url) return youTubeName(url);
  if (type === "article" && url) return new URL(url).hostname;
  return "Untitled source";
}

export function firstIssue(error: ZodError, fallback: string): string {
  return error.issues[0]?.message ?? fallback;
}

export function numberOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function storedEmbeddingProvider(
  value: unknown,
): SourceEmbeddingProvider | null {
  return typeof value === "string" &&
    EMBEDDING_PROVIDERS.has(value as SourceEmbeddingProvider)
    ? (value as SourceEmbeddingProvider)
    : null;
}

export function mergeEmbeddingProviders(
  current: SourceEmbeddingProvider | null,
  next: SourceEmbeddingProvider | null,
): SourceEmbeddingProvider | null {
  if (!current) return next;
  if (!next) return current;
  return current === next ? current : "mixed";
}
