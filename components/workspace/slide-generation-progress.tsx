"use client";

import { Spinner } from "@/components/ui/spinner";
import {
  estimateSlideRemainingSeconds,
  formatRemainingSeconds,
  slideGenerationLabel,
  slideGenerationPercent,
  type SlideGenerationProgress,
} from "@/lib/projects/progress";

interface SlideGenerationProgressViewProps {
  progress: SlideGenerationProgress;
  now: number;
  variant?: "default" | "onDark";
}

/**
 * Live slide-generation progress shared by the Studio card and the Slides tab.
 * Counts and the estimate come from the same stored progress fields the server
 * updates after each batch.
 */
export function SlideGenerationProgressView({
  progress,
  now,
  variant = "default",
}: SlideGenerationProgressViewProps) {
  const percent = slideGenerationPercent(progress);
  const remaining = estimateSlideRemainingSeconds(progress, now);
  const onDark = variant === "onDark";

  return (
    <div aria-live="polite" className={onDark ? "mt-2 space-y-1.5" : "space-y-2"}>
      <p
        className={`flex items-center gap-2 text-xs ${
          onDark ? "text-emerald-50" : "text-slate-600"
        }`}
      >
        <Spinner className="h-3.5 w-3.5" />
        <span>{slideGenerationLabel(progress)}</span>
      </p>

      <div
        role="progressbar"
        aria-label="Slides generated"
        aria-valuemin={0}
        aria-valuemax={Math.max(1, progress.totalSlides)}
        aria-valuenow={Math.min(progress.slidesCompleted, progress.totalSlides)}
        className={`h-1.5 overflow-hidden rounded-full ${
          onDark ? "bg-emerald-900/40" : "bg-slate-200"
        }`}
      >
        <div
          className={`h-full ${onDark ? "bg-white" : "bg-blue-700"}`}
          style={{ width: `${percent ?? 0}%` }}
        />
      </div>

      <p className={`text-xs ${onDark ? "text-emerald-100" : "text-slate-500"}`}>
        {progress.stage === "saving"
          ? "Saving the generated deck to Firestore…"
          : remaining !== null
            ? formatRemainingSeconds(remaining)
            : "Estimating remaining time…"}
        {percent !== null ? ` · ${percent}% of slides` : ""}
      </p>
    </div>
  );
}
