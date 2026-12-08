"use client";

import { Spinner } from "@/components/ui/spinner";

interface SlidesTabProps {
  locked: boolean;
}

export function SlidesTab({ locked }: SlidesTabProps) {
  if (locked) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
        <svg className="w-16 h-16 text-slate-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
        </svg>
        <h3 className="mt-4 text-lg font-medium text-slate-900">Slides tab locked</h3>
        <p className="mt-2 text-sm text-slate-600 max-w-md">
          Approve the outline in the <strong>Outline</strong> tab to unlock slide generation and editing.
        </p>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
      <svg className="w-16 h-16 text-slate-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
      </svg>
      <h3 className="mt-4 text-lg font-medium text-slate-900">Slide Editor (Phase 6)</h3>
      <p className="mt-2 text-sm text-slate-600 max-w-md">
        Live preview, per-slide regeneration, citation inspection, and autosave will be implemented in Phase 6.
      </p>
      <div className="mt-6 flex gap-3">
        <button disabled className="inline-flex items-center gap-2 rounded-md bg-slate-200 px-4 py-2 text-sm font-medium text-slate-500 cursor-not-allowed">
          Generate Slides
        </button>
        <button disabled className="inline-flex items-center gap-2 rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-500 cursor-not-allowed">
          Export PPTX
        </button>
      </div>
    </div>
  );
}