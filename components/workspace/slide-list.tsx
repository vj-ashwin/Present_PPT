"use client";

import type { Slide } from "@/lib/validation/slide-schema";
import { LAYOUT_LABELS, LAYOUT_TYPES } from "@/lib/validation/slide-schema";

interface SlideListProps {
  slides: Slide[];
  selectedId: string | null;
  onSelect: (slideId: string) => void;
}

/**
 * Compact slide navigator. Selecting a slide updates the preview, the form,
 * and the source-passage panel on the right.
 */
export function SlideList({ slides, selectedId, onSelect }: SlideListProps) {
  return (
    <aside className="flex w-full shrink-0 flex-col border-b border-slate-200 bg-slate-50 xl:w-52 xl:border-b-0 xl:border-r">
      <div className="flex items-baseline justify-between gap-3 px-3 py-2 xl:block xl:py-3">
        <h2 className="text-sm font-semibold text-slate-900">Slides</h2>
        <p className="mt-0 text-xs text-slate-500 xl:mt-0.5">
          {slides.length} {slides.length === 1 ? "slide" : "slides"}
        </p>
      </div>
      <ol className="flex gap-1 overflow-x-auto p-2 max-xl:[scrollbar-width:none] max-xl:[&::-webkit-scrollbar]:hidden xl:block xl:flex-1 xl:space-y-1 xl:overflow-y-auto">
        {slides.map((slide) => {
          const selected = slide.id === selectedId;
          const hasVisual = Boolean(slide.image || slide.mermaidCode);

          return (
            <li key={slide.id}>
              <button
                type="button"
                onClick={() => onSelect(slide.id)}
                aria-current={selected ? "true" : undefined}
                className={`w-40 shrink-0 rounded-md border px-2.5 py-2 text-left transition-colors xl:w-full ${
                  selected
                    ? "border-blue-300 bg-white shadow-sm"
                    : "border-transparent hover:border-slate-200 hover:bg-white"
                }`}
              >
                <span className="flex items-start gap-2">
                  <span
                    className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[11px] font-medium ${
                      selected
                        ? "bg-blue-700 text-white"
                        : "bg-slate-200 text-slate-600"
                    }`}
                  >
                    {slide.order + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span
                      className={`block truncate text-sm ${
                        selected
                          ? "font-medium text-slate-900"
                          : "text-slate-800"
                      }`}
                    >
                      {slide.title.trim() || "Untitled slide"}
                    </span>
                    <span className="mt-0.5 hidden items-center gap-1.5 text-xs text-slate-500 xl:flex">
                      <span className="truncate">
                        {LAYOUT_LABELS[slide.layout]}
                      </span>
                      {hasVisual && (
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500"
                          title="Has a visual"
                        />
                      )}
                      {slide.speakerNotes && (
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full bg-slate-400"
                          title="Has speaker notes"
                        />
                      )}
                    </span>
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </aside>
  );
}
