"use client";

import { getDisplayImageUrl } from "@/lib/visuals/image-url";
import type { Slide } from "@/lib/validation/slide-schema";
import { LAYOUT_LABELS } from "@/lib/validation/slide-schema";
import { MermaidRenderer } from "./mermaid-renderer";

/**
 * Read-only rendering of the current slide. It updates on every keystroke so
 * the form and the finished slide never drift apart.
 */
export function SlidePreview({ slide }: { slide: Slide }) {
  const bullets = slide.bullets.filter((point) => point.trim());
  const hasVisual = Boolean(slide.image || slide.mermaidCode);

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-100 p-3">
      <div className="rounded-md border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
              Slide {slide.order + 1} · {LAYOUT_LABELS[slide.layout]}
            </p>
            <h3 className="mt-1 break-words text-2xl font-semibold leading-tight text-slate-900">
              {slide.title.trim() || "Untitled slide"}
            </h3>
          </div>
          {slide.image && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={getDisplayImageUrl(slide.image.url)}
              alt={slide.image.attribution}
              className="h-24 w-32 shrink-0 rounded border border-slate-200 object-cover"
            />
          )}
        </div>

        <div className="mt-4">
          {bullets.length > 0 ? (
            <ul className="space-y-1.5">
              {bullets.map((point, index) => (
                <li
                  key={`${slide.id}-bullet-${index}`}
                  className="flex items-start gap-2 text-sm leading-relaxed text-slate-700"
                >
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-slate-400" />
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm italic text-slate-400">
              Add key points to see them here.
            </p>
          )}
        </div>

        {slide.mermaidCode && (
          <div className="mt-4 max-h-56 overflow-hidden">
            <MermaidRenderer
              code={slide.mermaidCode}
              type={slide.mermaidType ?? "flowchart"}
              caption={slide.mermaidType ?? "flowchart"}
            />
          </div>
        )}

        {!hasVisual && slide.suggestedVisual && (
          <p className="mt-4 rounded border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-xs italic text-slate-500">
            Suggested visual: {slide.suggestedVisual}
          </p>
        )}
      </div>

      {slide.speakerNotes && (
        <div className="mt-3 rounded-md border border-slate-200 bg-white px-4 py-3">
          <p className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
            Speaker notes
          </p>
          <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-slate-700">
            {slide.speakerNotes}
          </p>
        </div>
      )}
    </div>
  );
}
