import { Button } from "@/components/ui/button";
import type { SlideGenerationProgress } from "@/lib/projects/progress";
import { SlideGenerationProgressView } from "./slide-generation-progress";

interface SlidesTabEmptyProps {
  locked: boolean;
  slideGeneration: SlideGenerationProgress | null;
  progressNow: number;
  onGoToOutline?: () => void;
  onGenerateSlides?: () => void;
}

/** What the Slides tab shows before there is a deck to edit. */
export function SlidesTabEmpty({
  locked,
  slideGeneration,
  progressNow,
  onGoToOutline,
  onGenerateSlides,
}: SlidesTabEmptyProps) {
  if (locked) {
    return (
      <div className="flex h-full flex-1 flex-col items-center justify-center p-8 text-center">
        <svg
          className="h-16 w-16 text-slate-300"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={1.5}
            d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"
          />
        </svg>
        <h3 className="mt-4 text-base font-semibold text-slate-900">
          Slides tab locked
        </h3>
        <p className="mt-2 max-w-md text-sm text-slate-600">
          Approve the outline in the <strong>Outline</strong> tab and generate slides
          to unlock the deck editor.
        </p>
        {onGoToOutline ? (
          <Button variant="primary" className="mt-4" onClick={onGoToOutline}>
            Go to Outline
          </Button>
        ) : null}
      </div>
    );
  }

  if (slideGeneration) {
    return (
      <div className="flex h-full flex-1 flex-col items-center justify-center p-8">
        <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-6">
          <h3 className="text-base font-semibold text-slate-900">
            Generating your slide deck
          </h3>
          <p className="mt-1 text-sm text-slate-600">
            Slides are written in batches from your approved outline and
            source passages.
          </p>
          <div className="mt-4">
            <SlideGenerationProgressView
              progress={slideGeneration}
              now={progressNow}
            />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-1 flex-col items-center justify-center p-8 text-center">
      <h3 className="text-base font-semibold text-slate-900">No slide deck yet</h3>
      <p className="mt-2 max-w-md text-sm text-slate-600">
        Generate slides from an approved outline to start editing.
      </p>
      {onGenerateSlides ? (
        <Button variant="primary" className="mt-4" onClick={onGenerateSlides}>
          Generate slides
        </Button>
      ) : null}
    </div>
  );
}
