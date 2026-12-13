"use client";

import { Spinner } from "@/components/ui/spinner";
import type { Citation } from "@/lib/validation/outline-schema";

export interface SlidePassage {
  id: string;
  sourceId: string;
  sourceName: string;
  sourceType: string | null;
  location: Citation["location"];
  headingPath: string[];
  text: string;
}

interface SlidePassagesProps {
  passages: SlidePassage[];
  loading: boolean;
  error: string | null;
  hasCitations: boolean;
  onRetry: () => void;
}

const SOURCE_TYPE_LABELS: Record<string, string> = {
  pdf: "PDF",
  docx: "DOCX",
  pptx: "PPTX",
  youtube: "YouTube",
  article: "Article",
};

export function formatPassageLocation(location: Citation["location"]): string {
  if (location.kind === "page") return `Page ${location.page}`;
  if (location.kind === "timestamp") {
    const minutes = Math.floor(location.seconds / 60);
    const seconds = location.seconds % 60;
    return `Timestamp ${minutes}:${String(seconds).padStart(2, "0")}`;
  }
  return location.url;
}

/**
 * Shows the stored chunks that support the selected slide. The text comes from
 * the retrieved source passages, never from the model, so a teacher can verify
 * every claim before presenting it.
 */
export function SlidePassages({
  passages,
  loading,
  error,
  hasCitations,
  onRetry,
}: SlidePassagesProps) {
  return (
    <section className="rounded-lg border border-slate-200 bg-white">
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            Source passages
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            The stored text behind this slide&apos;s citations.
          </p>
        </div>
        {passages.length > 0 && (
          <span className="shrink-0 rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
            {passages.length}
          </span>
        )}
      </div>

      <div className="p-4">
        {!hasCitations ? (
          <p className="text-sm text-slate-500">
            This slide has no source citations. Regenerate it from the source
            material to attach evidence.
          </p>
        ) : loading ? (
          <div className="flex items-center gap-2 text-sm text-slate-600">
            <Spinner className="h-4 w-4" />
            Loading source passages…
          </div>
        ) : error ? (
          <div
            role="alert"
            className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
          >
            <p>{error}</p>
            <button
              type="button"
              onClick={onRetry}
              className="mt-2 font-medium underline underline-offset-4"
            >
              Try again
            </button>
          </div>
        ) : passages.length === 0 ? (
          <p className="text-sm text-slate-500">
            No stored passage matches the citations on this slide. Reprocess the
            source or regenerate the slide to refresh its citations.
          </p>
        ) : (
          <ul className="space-y-3">
            {passages.map((passage) => {
              const typeLabel = passage.sourceType
                ? SOURCE_TYPE_LABELS[passage.sourceType] ?? passage.sourceType
                : null;

              return (
                <li
                  key={passage.id}
                  className="rounded-md border border-slate-200 bg-slate-50 p-3"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 break-words text-sm font-medium text-slate-900">
                      {passage.sourceName}
                    </span>
                    {typeLabel && (
                      <span className="rounded bg-white px-1.5 py-0.5 text-[11px] font-medium uppercase tracking-wide text-slate-500 ring-1 ring-slate-200">
                        {typeLabel}
                      </span>
                    )}
                    <span className="text-xs font-medium text-slate-600">
                      {formatPassageLocation(passage.location)}
                    </span>
                  </div>

                  {passage.headingPath.length > 0 && (
                    <p className="mt-1 text-xs text-slate-500">
                      {passage.headingPath.join(" › ")}
                    </p>
                  )}

                  <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-700">
                    {passage.text}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
