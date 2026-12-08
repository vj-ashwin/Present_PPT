"use client";

import { type ChangeEvent } from "react";
import { Spinner } from "@/components/ui/spinner";
import { type SlideOutline, type LayoutType } from "@/lib/validation/outline-schema";

interface SlideItemProps {
  slide: SlideOutline;
  index: number;
  isEditing: boolean;
  editingSlideId: string | null;
  editTitle: string;
  editKeyPoints: string[];
  editLayout: LayoutType;
  LAYOUT_TYPES: LayoutType[];
  LAYOUT_LABELS: Record<LayoutType, string>;
  onStartEdit: (slide: SlideOutline) => void;
  onSaveEdit: () => void;
  onCancelEdit: () => void;
  onMoveUp: (index: number) => void;
  onMoveDown: (index: number) => void;
  onDeleteSlide: (slideId: string) => void;
  onAddKeyPoint: () => void;
  onRemoveKeyPoint: (index: number) => void;
  onUpdateKeyPoint: (index: number, value: string) => void;
  onUpdateEditTitle: (value: string) => void;
  onUpdateEditLayout: (value: LayoutType) => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
  canDelete: boolean;
  formatCitation: (citation: { sourceId: string; location: { kind: string; page?: number; seconds?: number; url?: string }; headingPath: string[] }) => string;
}

export function SlideItem({
  slide,
  index,
  isEditing,
  editingSlideId,
  editTitle,
  editKeyPoints,
  editLayout,
  LAYOUT_TYPES,
  LAYOUT_LABELS,
  onStartEdit,
  onSaveEdit,
  onCancelEdit,
  onMoveUp,
  onMoveDown,
  onDeleteSlide,
  onAddKeyPoint,
  onRemoveKeyPoint,
  onUpdateKeyPoint,
  onUpdateEditTitle,
  onUpdateEditLayout,
  canMoveUp,
  canMoveDown,
  canDelete,
  formatCitation,
}: SlideItemProps) {
  return (
    <div
      key={slide.id}
      className="rounded-lg border border-slate-200 bg-white overflow-hidden"
    >
      <div className="p-4 border-b border-slate-100 flex items-start justify-between gap-4">
        <div className="flex items-start gap-3 flex-1 min-w-0">
          <div className="flex items-center gap-2 shrink-0 text-slate-400">
            <button
              onClick={() => onMoveUp(index)}
              disabled={!canMoveUp}
              className="p-1 rounded hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed"
              aria-label="Move up"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" />
              </svg>
            </button>
            <button
              onClick={() => onMoveDown(index)}
              disabled={!canMoveDown}
              className="p-1 rounded hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed"
              aria-label="Move down"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </button>
          </div>

          <div className="flex-1 min-w-0">
            {isEditing ? (
              <input
                type="text"
                value={editTitle}
                onChange={(e: ChangeEvent<HTMLInputElement>) => onUpdateEditTitle(e.target.value)}
                className="w-full rounded-md border border-blue-300 px-3 py-1.5 text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200"
                autoFocus
              />
            ) : (
              <h4 className="font-medium text-slate-900 truncate">
                {slide.order + 1}. {slide.title}
              </h4>
            )}
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                {LAYOUT_LABELS[slide.layoutType]}
              </span>
              <span className="text-xs text-slate-500">
                ~{slide.estimatedMinutes} min
              </span>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {isEditing ? (
            <div className="flex gap-2">
              <button
                onClick={onSaveEdit}
                className="rounded-md bg-emerald-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-800"
              >
                Save
              </button>
              <button
                onClick={onCancelEdit}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100"
              >
                Cancel
              </button>
            </div>
          ) : (
            <div className="flex gap-2">
              <button
                onClick={() => onStartEdit(slide)}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100"
              >
                Edit
              </button>
              <button
                onClick={() => onDeleteSlide(slide.id)}
                disabled={!canDelete}
                className="rounded-md border border-red-300 px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-30 disabled:cursor-not-allowed"
              >
                Delete
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="p-4 space-y-3">
        {isEditing ? (
          <div className="space-y-3">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Layout Type</label>
              <select
                value={editLayout}
                onChange={(e: ChangeEvent<HTMLSelectElement>) => onUpdateEditLayout(e.target.value as LayoutType)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
              >
                {LAYOUT_TYPES.map((lt) => (
                  <option key={lt} value={lt}>{LAYOUT_LABELS[lt]}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">Key Points (max 5)</label>
              <div className="space-y-2">
                {editKeyPoints.map((kp, i) => (
                  <div key={i} className="flex gap-2">
                    <input
                      type="text"
                      value={kp}
                      onChange={(e: ChangeEvent<HTMLInputElement>) => onUpdateKeyPoint(i, e.target.value)}
                      className="flex-1 rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
                      placeholder={`Key point ${i + 1}`}
                      maxLength={200}
                    />
                    {editKeyPoints.length > 1 && (
                      <button
                        type="button"
                        onClick={() => onRemoveKeyPoint(i)}
                        className="shrink-0 p-2 text-red-600 hover:text-red-800"
                        aria-label={`Remove key point ${i + 1}`}
                      >
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                      </button>
                    )}
                  </div>
                ))}
                {editKeyPoints.length < 5 && (
                  <button
                    type="button"
                    onClick={onAddKeyPoint}
                    className="text-sm font-medium text-blue-700 hover:text-blue-800 underline"
                  >
                    + Add key point
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1">
              {slide.keyPoints.map((kp, i) => (
                <p key={i} className="text-sm text-slate-700 flex items-start gap-2">
                  <span className="shrink-0 text-slate-400">•</span>
                  {kp}
                </p>
              ))}
            </div>

            {slide.suggestedVisual && (
              <p className="text-sm italic text-slate-500">
                <span className="font-medium">Suggested visual:</span> {slide.suggestedVisual}
              </p>
            )}

            {slide.sourceCitations.length > 0 && (
              <div className="group">
                <div className="text-sm font-medium text-slate-600 cursor-pointer flex items-center gap-1">
                  Source citations ({slide.sourceCitations.length})
                  <svg className="w-4 h-4 transition-transform group-open:rotate-90" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                  </svg>
                </div>
                <ul className="mt-2 space-y-1 ml-4 text-xs text-slate-500">
                  {slide.sourceCitations.map((c, i) => (
                    <li key={i} className="font-mono">{formatCitation(c)}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}