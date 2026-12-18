"use client";

import { useState, type ChangeEvent } from "react";
import type {
  LayoutType,
  Slide,
  SlideImage,
} from "@/lib/validation/slide-schema";
import type { MermaidDiagram } from "@/lib/validation/outline-schema";
import { buildImageSearchQuery } from "@/lib/visuals/wikimedia";
import { LAYOUT_LABELS, LAYOUT_TYPES } from "@/lib/validation/slide-schema";
import { MermaidRenderer } from "./mermaid-renderer";
import { WikimediaImagePicker } from "./wikimedia-image-picker";
import { SlideImagePanel } from "./slide-image-panel";
import type { SlideImageController } from "./use-slide-image";
import { resolveSlideVisual } from "@/lib/visuals/resolve-slide-visual";

interface SlideEditorFormProps {
  projectId: string;
  projectSubject?: string;
  slide: Slide;
  onChange: (patch: Partial<Slide>) => void;
  imageController?: SlideImageController;
}

const MERMAID_TYPES: Array<{ value: MermaidDiagram["type"]; label: string }> = [
  { value: "flowchart", label: "Flowchart" },
  { value: "sequenceDiagram", label: "Sequence diagram" },
  { value: "mindmap", label: "Mindmap" },
  { value: "stateDiagram-v2", label: "State diagram" },
  { value: "timeline", label: "Timeline" },
  { value: "classDiagram", label: "Class diagram" },
  { value: "erDiagram", label: "ER diagram" },
  { value: "pie", label: "Pie chart" },
  { value: "quadrantChart", label: "Quadrant chart" },
  { value: "journey", label: "User journey" },
  { value: "gitGraph", label: "Git graph" },
  { value: "C4Context", label: "C4 context" },
];

const DEFAULT_MERMAID_CODE = "flowchart TD\n  A[Concept] --> B[Example]";

function KeyPointRow({
  value,
  index,
  onChange,
  onRemove,
}: {
  value: string;
  index: number;
  onChange: (value: string) => void;
  onRemove: () => void;
}) {
  return (
    <div className="flex gap-2">
      <input
        type="text"
        value={value}
        onChange={(event: ChangeEvent<HTMLInputElement>) =>
          onChange(event.target.value)
        }
        maxLength={200}
        placeholder={`Key point ${index + 1}`}
        aria-label={`Key point ${index + 1}`}
        className="min-w-0 flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
      />
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove key point ${index + 1}`}
        className="shrink-0 rounded-md border border-slate-300 px-2.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700"
      >
        <svg
          className="h-4 w-4"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2}
            d="M6 18L18 6M6 6l12 12"
          />
        </svg>
      </button>
    </div>
  );
}

/**
 * Form-based editor for the selected slide. Every change is pushed upward
 * immediately so the preview stays in sync and the workspace can autosave the
 * active outline.
 */
function hasImage(slide: Slide): boolean {
  return Boolean(slide.storedImage || slide.image?.url);
}

function hasDiagram(slide: Slide): boolean {
  return Boolean(slide.mermaidCode?.trim());
}

export function SlideEditorForm({
  projectId,
  projectSubject,
  slide,
  onChange,
  imageController,
}: SlideEditorFormProps) {
  const [showImagePicker, setShowImagePicker] = useState(false);
  // Keep the diagram editor open when a teacher clears the code. An empty
  // diagram is removed from the outline on the next autosave.
  const [showMermaid, setShowMermaid] = useState(Boolean(slide.mermaidCode));

  const updateKeyPoint = (index: number, value: string) => {
    onChange({
      bullets: slide.bullets.map((point, pointIndex) =>
        pointIndex === index ? value : point,
      ),
    });
  };

  const removeKeyPoint = (index: number) => {
    onChange({
      bullets: slide.bullets.filter((_, pointIndex) => pointIndex !== index),
    });
  };

  const addKeyPoint = () => {
    if (slide.bullets.length >= 7) return;
    onChange({ bullets: [...slide.bullets, ""] });
  };

  const updateMermaidCode = (code: string) => {
    if (!code.trim()) {
      onChange({ mermaidCode: undefined, mermaidType: undefined });
      return;
    }

    onChange({
      mermaidCode: code,
      mermaidType: slide.mermaidType ?? "flowchart",
    });
  };

  const updateMermaidType = (type: MermaidDiagram["type"]) => {
    onChange({
      mermaidType: type,
      mermaidCode: slide.mermaidCode || DEFAULT_MERMAID_CODE,
    });
  };

  return (
    <div className="space-y-4 rounded-lg border border-slate-200 bg-white p-4">
      <div>
        <label
          htmlFor={`slide-title-${slide.id}`}
          className="block text-sm font-medium text-slate-700"
        >
          Title
        </label>
        <input
          id={`slide-title-${slide.id}`}
          type="text"
          value={slide.title}
          onChange={(event) => onChange({ title: event.target.value })}
          maxLength={200}
          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
          placeholder="Slide title"
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label
            htmlFor={`slide-layout-${slide.id}`}
            className="block text-sm font-medium text-slate-700"
          >
            Layout
          </label>
          <select
            id={`slide-layout-${slide.id}`}
            value={slide.layout}
            onChange={(event: ChangeEvent<HTMLSelectElement>) =>
              onChange({ layout: event.target.value as LayoutType })
            }
            className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
          >
            {LAYOUT_TYPES.map((layout) => (
              <option key={layout} value={layout}>
                {LAYOUT_LABELS[layout]}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor={`slide-minutes-${slide.id}`}
            className="block text-sm font-medium text-slate-700"
          >
            Estimated minutes
          </label>
          <input
            id={`slide-minutes-${slide.id}`}
            type="number"
            min={1}
            max={30}
            value={slide.estimatedMinutes}
            onChange={(event) => {
              const minutes = Number.parseInt(event.target.value, 10);
              if (!Number.isFinite(minutes)) return;
              onChange({
                estimatedMinutes: Math.min(30, Math.max(1, minutes)),
              });
            }}
            className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
          />
        </div>
      </div>

      <div>
        <div className="flex items-center justify-between">
          <span className="block text-sm font-medium text-slate-700">
            Key points
          </span>
          <span className="text-xs text-slate-500">
            {slide.bullets.length}/7
          </span>
        </div>
        <p className="mt-0.5 text-xs text-slate-500">
          Max 7 bullets, about 8 words each. Put the explanation in speaker
          notes.
        </p>
        <div className="mt-2 space-y-2">
          {slide.bullets.map((point, index) => (
            <KeyPointRow
              key={`${slide.id}-key-point-${index}`}
              value={point}
              index={index}
              onChange={(value) => updateKeyPoint(index, value)}
              onRemove={() => removeKeyPoint(index)}
            />
          ))}
          {slide.bullets.length < 7 && (
            <button
              type="button"
              onClick={addKeyPoint}
              className="text-sm font-medium text-blue-700 underline underline-offset-4 hover:text-blue-800"
            >
              + Add key point
            </button>
          )}
        </div>
      </div>

      <div>
        <label
          htmlFor={`slide-notes-${slide.id}`}
          className="block text-sm font-medium text-slate-700"
        >
          Speaker notes
        </label>
        <p className="mt-0.5 text-xs text-slate-500">
          Explanation for the presenter. Notes are not counted in the slide
          face.
        </p>
        <textarea
          id={`slide-notes-${slide.id}`}
          value={slide.speakerNotes ?? ""}
          onChange={(event) => onChange({ speakerNotes: event.target.value })}
          maxLength={4000}
          rows={4}
          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
          placeholder="Add context, examples, or a derivation for the presenter…"
        />
        <p className="mt-1 text-right text-xs text-slate-400">
          {(slide.speakerNotes ?? "").length}/4000
        </p>
      </div>

      <div>
        <label
          htmlFor={`slide-visual-${slide.id}`}
          className="block text-sm font-medium text-slate-700"
        >
          Suggested visual
        </label>
        <input
          id={`slide-visual-${slide.id}`}
          type="text"
          value={slide.suggestedVisual ?? ""}
          onChange={(event) =>
            onChange({ suggestedVisual: event.target.value })
          }
          maxLength={500}
          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
          placeholder="Describe a useful diagram or photo in one sentence"
        />
      </div>

      <SlideImagePanel
        slide={slide}
        controller={imageController}
        onChange={onChange}
        onOpenPicker={() => setShowImagePicker(true)}
      />

      {hasImage(slide) || hasDiagram(slide) ? (
        <div
          role="radiogroup"
          aria-label="Visual Source"
          className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4"
        >
          <span className="text-sm font-medium text-slate-700">Visual Source</span>
          <div className="inline-flex overflow-hidden rounded-md border border-slate-300">
            {(
              [
                { mode: "image", label: "Image", enabled: hasImage(slide) },
                { mode: "mermaid", label: "Mermaid Diagram", enabled: hasDiagram(slide) },
              ] as const
            ).map(({ mode, label, enabled }) => {
              const active = resolveSlideVisual(slide).kind === (mode === "image" ? "image" : "diagram");
              return (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={!enabled}
                  title={enabled ? undefined : mode === "image" ? "Upload or add an image first" : "This slide has no diagram"}
                  onClick={() =>
                    onChange({
                      visual: { activeMode: mode },
                      visualPreference: mode === "image" ? "image" : "diagram",
                    })
                  }
                  className={`px-3 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                    active
                      ? "bg-blue-700 text-white"
                      : "bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      <div className="border-t border-slate-100 pt-4">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium text-slate-700">Diagram</span>
          {showMermaid && (
            <button
              type="button"
              onClick={() => {
                setShowMermaid(false);
                onChange({ mermaidCode: undefined, mermaidType: undefined });
              }}
              className="text-xs font-medium text-red-700 underline underline-offset-4 hover:text-red-800"
            >
              Remove
            </button>
          )}
        </div>

        {showMermaid ? (
          <div className="mt-2 space-y-2">
            <select
              value={slide.mermaidType ?? "flowchart"}
              onChange={(event: ChangeEvent<HTMLSelectElement>) =>
                updateMermaidType(event.target.value as MermaidDiagram["type"])
              }
              aria-label="Diagram type"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
            >
              {MERMAID_TYPES.map((type) => (
                <option key={type.value} value={type.value}>
                  {type.label}
                </option>
              ))}
            </select>
            <textarea
              value={slide.mermaidCode ?? ""}
              onChange={(event) => updateMermaidCode(event.target.value)}
              rows={6}
              spellCheck={false}
              aria-label="Mermaid code"
              className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
              placeholder="flowchart TD&#10;  A[Concept] --> B[Example]"
            />
            {slide.mermaidCode?.trim() ? (
              <MermaidRenderer
                code={slide.mermaidCode}
                type={slide.mermaidType ?? "flowchart"}
                caption={slide.mermaidType ?? "flowchart"}
              />
            ) : (
              <p className="rounded-md border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-500">
                Add Mermaid code to render the diagram live.
              </p>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              setShowMermaid(true);
              onChange({
                mermaidType: "flowchart",
                mermaidCode: DEFAULT_MERMAID_CODE,
              });
            }}
            className="mt-2 flex w-full items-center justify-center gap-2 rounded-md border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
          >
            + Add Mermaid diagram
          </button>
        )}
      </div>

      <div className="flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-500">
        <span>Sources cited: {slide.citations.length}</span>
      </div>

      {showImagePicker && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setShowImagePicker(false)}
        >
          <div
            className="flex max-h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-lg bg-white shadow-xl"
            onClick={(event) => event.stopPropagation()}
          >
            <WikimediaImagePicker
              projectId={projectId}
              searchContext={{
                title: slide.title,
                keyPoints: slide.bullets,
                suggestedVisual: slide.suggestedVisual,
                subject: projectSubject,
              }}
              initialQuery={buildImageSearchQuery({
                title: slide.title,
                keyPoints: slide.bullets,
                suggestedVisual: slide.suggestedVisual,
                subject: projectSubject,
              })}
              onSelect={async (image) => {
                if (image?.source === "external" && imageController) {
                  // Import into our own storage so the image stays stable and
                  // reaches the exported deck.
                  return imageController.importExternal({
                    url: image.url,
                    attribution: image.attribution,
                    alt: image.description ?? image.title,
                  });
                }
                if (image && slide.storedImage && imageController) {
                  // The server owns stored images; remove it before switching.
                  if (!(await imageController.remove())) return false;
                }
                onChange({ image: image ?? undefined });
                return true;
              }}
              onClose={() => setShowImagePicker(false)}
              currentImage={slide.image ?? undefined}
            />
          </div>
        </div>
      )}
    </div>
  );
}
