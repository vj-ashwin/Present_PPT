"use client";

import { Spinner } from "./spinner";

type SourceStatus = "queued" | "processing" | "ready" | "failed";

const STATUS_CLASSES: Record<SourceStatus, string> = {
  queued: "bg-slate-100 text-slate-700",
  processing: "bg-amber-100 text-amber-800",
  ready: "bg-emerald-100 text-emerald-800",
  failed: "bg-red-100 text-red-700",
};

const STATUS_LABELS: Record<SourceStatus, string> = {
  queued: "Queued",
  processing: "Processing",
  ready: "Ready",
  failed: "Failed",
};

export interface SourceStatusBadgeProps {
  status: SourceStatus;
  onReprocess?: () => void;
}

export default function SourceStatusBadge({
  status,
  onReprocess,
}: SourceStatusBadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full px-2 py-1 text-xs font-medium ${STATUS_CLASSES[status]}`}
    >
      {status === "processing" ? (
        <Spinner className="h-3 w-3" />
      ) : null}
      {STATUS_LABELS[status]}
      {(status === "failed" || status === "queued") && onReprocess ? (
        <button
          type="button"
          onClick={onReprocess}
          className="underline underline-offset-2"
          title="Reprocess source"
        >
          Retry
        </button>
      ) : null}
    </span>
  );
}
