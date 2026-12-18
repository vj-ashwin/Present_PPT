"use client";

import { formatRemainingSeconds } from "@/lib/projects/progress";
import type { ExportProgress } from "./use-deck-export";

export function ExportProgressBar({
  progress,
}: {
  progress: ExportProgress | null;
}) {
  if (!progress) return null;

  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={progress.percent}
      aria-label="Export progress"
      className="space-y-1"
    >
      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
        <div
          className="h-full rounded-full bg-blue-600 transition-[width] duration-200"
          style={{ width: `${progress.percent}%` }}
        />
      </div>
      <p className="flex justify-between text-xs text-slate-600">
        <span>
          {progress.label} · {progress.percent}%
        </span>
        <span>
          {progress.remainingSeconds === null
            ? "Estimating time…"
            : progress.remainingSeconds <= 0
              ? "Finishing"
              : formatRemainingSeconds(progress.remainingSeconds)}
        </span>
      </p>
    </div>
  );
}
