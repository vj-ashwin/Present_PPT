"use client";

import type { ChangeEvent } from "react";
import { Spinner } from "@/components/ui/spinner";
import SourceStatusBadge from "@/components/ui/source-status-badge";
import {
  embeddingPercent,
  embeddingProviderLabel,
  estimateRemainingSeconds,
  formatRemainingSeconds,
  processingStageLabel,
  sourcePartsLabel,
} from "@/lib/projects/progress";
import type { SourceSummary } from "@/lib/projects/types";
import { SOURCE_TYPE_LABELS } from "./source-upload";

interface SourceCardProps {
  source: SourceSummary;
  now: number;
  pendingAction: string | null;
  gateBlocked: boolean;
  queueRunning: boolean;
  busy: boolean;
  onResumeFile: (
    event: ChangeEvent<HTMLInputElement>,
    source: SourceSummary,
  ) => void;
  onReprocess: () => void;
  onRemove: (source: SourceSummary) => void;
}

/** Similar files often differ only at the end, so the middle is cut instead. */
function shortenMiddle(name: string): string {
  return name.length > 72 ? `${name.slice(0, 40).trimEnd()}\u2026${name.slice(-28).trimStart()}` : name;
}

export function SourceCard({
  source,
  now,
  pendingAction,
  gateBlocked,
  queueRunning,
  busy,
  onResumeFile,
  onReprocess,
  onRemove,
}: SourceCardProps) {
    const deleting = pendingAction === `delete-${source.id}`;
    const retrying = pendingAction === `retry-${source.id}`;
    const canRetry =
      !!source.url &&
      (source.type === "youtube" || source.type === "article");
    const embeddingProgress = embeddingPercent(source);
    const remainingSeconds =
      source.status === "processing"
        ? estimateRemainingSeconds(source, now)
        : null;
    const providerLabel = embeddingProviderLabel(source.embeddingProvider);
    const partsLabel = sourcePartsLabel(source);
    const partial =
      source.status === "failed" &&
      source.totalParts > 1 &&
      source.partsCompleted > 0;
  
  
  return (
    <li className="px-4 py-3">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {partial ? (
              <span className="inline-flex items-center gap-2 rounded-full bg-amber-100 px-2 py-1 text-xs font-medium text-amber-800">
                Partially ready ({source.partsCompleted}/
                {source.totalParts})
                {!gateBlocked && !queueRunning ? (
                  <label className="cursor-pointer underline underline-offset-2">
                    Resume
                    <input
                      type="file"
                      className="sr-only"
                      accept={`.${source.type}`}
                      onChange={(event) =>
                        onResumeFile(event, source)
                      }
                    />
                  </label>
                ) : null}
              </span>
            ) : (
            <SourceStatusBadge
              status={source.status}
              onReprocess={
                canRetry &&
                !gateBlocked &&
                (source.status === "failed" || source.status === "queued")
                  ? onReprocess
                  : undefined
              }
            />
            )}
            <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
              {SOURCE_TYPE_LABELS[source.type]}
            </span>
          </div>
  
          <p
            className="mt-1 break-words text-sm font-medium text-slate-900"
            title={source.name}
          >
            {shortenMiddle(source.name)}
          </p>
  
          <p className="mt-0.5 text-xs text-slate-600">
            {source.status === "ready"
              ? `${source.chunkCount} ${source.chunkCount === 1 ? "chunk" : "chunks"} embedded${
                  providerLabel ? ` · via ${providerLabel}` : ""
                }${partsLabel ? ` · ${partsLabel}` : ""}`
              : source.status === "processing"
              ? processingStageLabel(source)
              : source.status === "queued"
              ? "Waiting to be processed"
              : partial
              ? `${source.partsCompleted} of ${source.totalParts} parts are ready and can be used. Resume with the same file to process the rest.`
              : `Processing failed${partsLabel ? ` · ${partsLabel}` : ""}`}
          </p>
  
          {source.status === "processing" &&
          (source.stage === "embedding" ||
            source.stage === "saving") &&
          source.totalChunks > 0 ? (
            <div className="mt-2 max-w-sm space-y-1">
              <div
                role="progressbar"
                aria-label={
                  source.stage === "saving"
                    ? "Chunks stored"
                    : "Chunks embedded"
                }
                aria-valuemin={0}
                aria-valuemax={source.totalChunks}
                aria-valuenow={Math.min(
                  source.chunksCompleted,
                  source.totalChunks,
                )}
                className="h-1.5 overflow-hidden rounded-full bg-slate-200"
              >
                <div
                  className="h-full bg-blue-700"
                  style={{ width: `${embeddingProgress ?? 0}%` }}
                />
              </div>
              <p className="text-xs text-slate-500">
                {source.stage === "embedding"
                  ? remainingSeconds !== null
                    ? formatRemainingSeconds(remainingSeconds)
                    : "Estimating remaining time…"
                  : "Writing chunks to Firestore…"}
                {embeddingProgress !== null
                  ? ` · ${embeddingProgress}% of chunks ${
                      source.stage === "saving"
                        ? "stored"
                        : "embedded"
                    }`
                  : ""}
              </p>
            </div>
          ) : null}
  
          {source.error && (partial || source.status === "ready") ? (
            <details className="mt-1 text-xs text-slate-600">
              <summary className="cursor-pointer py-1">
                {partial ? "Why it stopped" : "The last update did not finish"}
              </summary>
              <p className="break-words">{source.error}</p>
            </details>
          ) : source.error ? (
            <p className="mt-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
              {source.error}
            </p>
          ) : null}
  
          {retrying ? (
            <p className="mt-2 inline-flex items-center gap-2 text-sm text-slate-600" aria-live="polite">
              <Spinner className="h-3.5 w-3.5" />
              Reprocessing this source…
            </p>
          ) : null}
        </div>
  
        <button
          type="button"
          onClick={() => onRemove(source)}
          disabled={busy}
          title={`Remove ${source.name}`}
          className="-mr-2 inline-flex min-h-8 shrink-0 items-center rounded px-2 text-xs font-medium text-slate-600 transition-colors pointer-coarse:min-h-11 hover:text-red-700 disabled:cursor-not-allowed disabled:text-slate-300"
        >
          {deleting ? (
            <>
              <Spinner className="mr-1 inline h-3 w-3" />
              Removing…
            </>
          ) : (
            "Remove"
          )}
        </button>
      </div>
    </li>
  );
}
