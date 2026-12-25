"use client";

import type { Slide } from "@/lib/validation/slide-schema";
import { LAYOUT_LABELS } from "@/lib/validation/slide-schema";
import { resolveSlideVisual } from "@/lib/visuals/resolve-slide-visual";

interface SlideListProps {
  slides: Slide[];
  selectedId: string | null;
  onSelect: (slideId: string) => void;
  dropTargetId?: string | null;
}

/**
 * Compact slide navigator. Selecting a slide updates the preview, the form,
 * and the source-passage panel on the right.
 */
export function SlideList({ slides, selectedId, onSelect, dropTargetId }: SlideListProps) {
  // Up/Down (and Left/Right in the horizontal strip) move the selection and
  // keep focus on the chosen slide so the list works without a mouse.
  const handleKeyDown = (event: React.KeyboardEvent<HTMLOListElement>) => {
    const forward = event.key === "ArrowDown" || event.key === "ArrowRight";
    const backward = event.key === "ArrowUp" || event.key === "ArrowLeft";
    if (!forward && !backward) return;
    const current = slides.findIndex((slide) => slide.id === selectedId);
    const next = slides[Math.min(slides.length - 1, Math.max(0, current + (forward ? 1 : -1)))];
    if (!next) return;
    event.preventDefault();
    onSelect(next.id);
    const list = event.currentTarget;
    requestAnimationFrame(() => {
      list
        .querySelector<HTMLButtonElement>(`[data-slide-drop="${CSS.escape(next.id)}"] button`)
        ?.focus();
    });
  };

  return (
    <aside className="flex w-full shrink-0 flex-col border-b border-slate-200 bg-slate-50 xl:w-52 xl:border-b-0 xl:border-r">
      <div className="hidden px-3 py-3 xl:block">
        <h2 className="text-sm font-semibold text-slate-900">Slides</h2>
        <p className="mt-0 text-xs text-slate-600 xl:mt-0.5">
          {slides.length} {slides.length === 1 ? "slide" : "slides"}
        </p>
      </div>
      <ol
        aria-label="Slides"
        onKeyDown={handleKeyDown}
        className="flex items-center gap-1 overflow-x-auto p-1.5 max-xl:[scrollbar-width:none] max-xl:[&::-webkit-scrollbar]:hidden xl:block xl:flex-1 xl:space-y-1 xl:overflow-y-auto"
      >
        <li className="shrink-0 px-1.5 text-xs tabular-nums text-slate-600 xl:hidden">
          {Math.max(0, slides.findIndex((slide) => slide.id === selectedId)) + 1}/
          {slides.length}
        </li>
        {slides.map((slide) => {
          const selected = slide.id === selectedId;
          const hasVisual = resolveSlideVisual(slide).kind !== "none";

          return (
            <li key={slide.id} data-slide-drop={slide.id}>
              <button
                type="button"
                onClick={() => onSelect(slide.id)}
                aria-current={selected ? "true" : undefined}
                className={`w-40 shrink-0 rounded-md border px-3 py-2 text-left transition-colors xl:w-full ${
                  dropTargetId === slide.id
                    ? "border-blue-600 bg-blue-50 ring-2 ring-blue-300"
                    : selected
                    ? "border-blue-600 bg-white shadow-sm outline outline-2 -outline-offset-2 outline-blue-600"
                    : "border-transparent hover:border-slate-200 hover:bg-white"
                }`}
              >
                <span className="flex items-start gap-2">
                  <span
                    className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-xs font-medium ${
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
