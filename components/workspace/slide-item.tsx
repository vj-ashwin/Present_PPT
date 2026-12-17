"use client";

import { useState, type ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import { Spinner } from "@/components/ui/spinner";
import { apiFetch, ApiClientError } from "@/lib/api/client";
import { GenerationErrorAlert, toWorkspaceError, type WorkspaceError } from "./generation-error";
import { QuotaGateNotice } from "./quota-gate-notice";
import { FREE_LIMIT_ZERO_CODE } from "@/config/limit-copy";
import {
  quotaActionButtonLabel,
  quotaActionGate,
  type QuotaSnapshot,
} from "@/lib/limits/quota-display";
import { type SlideOutline, type LayoutType, type WikimediaImage } from "@/lib/validation/outline-schema";
import { buildImageSearchQuery } from "@/lib/visuals/wikimedia";
import { MermaidRenderer } from "./mermaid-renderer";
import { WikimediaImageDisplay, WikimediaImagePicker } from "./wikimedia-image-picker";

interface SlideItemProps {
  slide: SlideOutline;
  index: number;
  isEditing: boolean;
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
  projectId: string;
  projectSubject?: string;
  onSlideUpdate: (slide: SlideOutline) => void;
  quota?: QuotaSnapshot | null;
  onQuotaRefresh?: () => void;
}

interface VisualState {
  showMermaidModal: boolean;
  mermaidGenerating: boolean;
  mermaidError: WorkspaceError | null;
  mermaidErrorRetry: "generate" | null;
  showImagePicker: boolean;
  imageError: WorkspaceError | null;
  mermaidCode: string;
  mermaidType: string;
}

export function SlideItem({
  slide,
  index,
  isEditing,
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
  projectId,
  projectSubject,
  onSlideUpdate,
  quota,
  onQuotaRefresh,
}: SlideItemProps) {
  const router = useRouter();
  const diagramGate = quotaActionGate(quota, "aiCall");
  const [visualState, setVisualState] = useState<VisualState>({
    showMermaidModal: false,
    mermaidGenerating: false,
    mermaidError: null,
    mermaidErrorRetry: null,
    showImagePicker: false,
    imageError: null,
    mermaidCode: slide.mermaidDiagram?.code ?? "",
    mermaidType: slide.mermaidDiagram?.type ?? "flowchart",
  });

  const hasVisual = slide.mermaidDiagram || slide.image;
  const diagramLayouts = ["ConceptDiagram", "Flowchart", "ComparisonTable", "FormulaExample", "Summary", "ExamQA"];
  const canHaveDiagram = diagramLayouts.includes(slide.layoutType);

  const handleGenerateMermaid = async () => {
    if (diagramGate.blocked) {
      setVisualState((prev) => ({
        ...prev,
        mermaidError: {
          message: diagramGate.message ?? "Diagram generation is unavailable.",
          code: diagramGate.zero ? FREE_LIMIT_ZERO_CODE : "QUOTA_EXCEEDED",
        },
        mermaidErrorRetry: null,
      }));
      return;
    }

    setVisualState((prev) => ({
      ...prev,
      mermaidGenerating: true,
      mermaidError: null,
      mermaidErrorRetry: null,
    }));

    try {
      const response = await apiFetch(`/api/projects/${projectId}/visuals`, {
        method: "POST",
        body: JSON.stringify({ action: "generate-mermaid", slideId: slide.id }),
      });

      const data = (await response.json()) as { outline: { slides: SlideOutline[] } };
      const updatedSlide = data.outline.slides.find((s) => s.id === slide.id);
      if (updatedSlide && updatedSlide.mermaidDiagram) {
        const { mermaidDiagram } = updatedSlide;
        setVisualState((prev) => ({
          ...prev,
          mermaidCode: mermaidDiagram.code,
          mermaidType: mermaidDiagram.type,
        }));
        onSlideUpdate(updatedSlide);
      }
      onQuotaRefresh?.();
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace("/signin");
        return;
      }
      const workspaceError = toWorkspaceError(err, "Failed to generate diagram");
      if (
        workspaceError.code === FREE_LIMIT_ZERO_CODE ||
        workspaceError.code === "QUOTA_EXCEEDED"
      ) {
        onQuotaRefresh?.();
      }
      setVisualState((prev) => ({
        ...prev,
        mermaidError: workspaceError,
        mermaidErrorRetry:
          workspaceError.code === FREE_LIMIT_ZERO_CODE ? null : "generate",
      }));
    } finally {
      setVisualState((prev) => ({ ...prev, mermaidGenerating: false }));
    }
  };

  const handleRemoveMermaid = async () => {
    setVisualState((prev) => ({
      ...prev,
      mermaidError: null,
      mermaidErrorRetry: null,
    }));
    try {
      await apiFetch(`/api/projects/${projectId}/visuals`, {
        method: "POST",
        body: JSON.stringify({ action: "remove-visual", slideId: slide.id, visualType: "mermaid" }),
      });
      onSlideUpdate({ ...slide, mermaidDiagram: undefined });
      setVisualState((prev) => ({ ...prev, mermaidCode: "", showMermaidModal: false }));
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace("/signin");
        return;
      }
      setVisualState((prev) => ({
        ...prev,
        mermaidError: toWorkspaceError(err, "Failed to remove diagram"),
        mermaidErrorRetry: null,
      }));
    }
  };

  const handleImageSelect = async (image: WikimediaImage | null): Promise<boolean> => {
    setVisualState((prev) => ({ ...prev, imageError: null }));

    if (image === null) {
      try {
        await apiFetch(`/api/projects/${projectId}/visuals`, {
          method: "POST",
          body: JSON.stringify({ action: "remove-visual", slideId: slide.id, visualType: "image" }),
        });
        onSlideUpdate({ ...slide, image: undefined });
        return true;
      } catch (err) {
        if (err instanceof ApiClientError && err.status === 401) {
          router.replace("/signin");
          return false;
        }
        setVisualState((prev) => ({
          ...prev,
          imageError: toWorkspaceError(err, "Failed to remove image"),
        }));
        return false;
      }
    }

    try {
      const response = await apiFetch(`/api/projects/${projectId}/visuals`, {
        method: "POST",
        body: JSON.stringify({ action: "attach-image", slideId: slide.id, image }),
      });

      const data = (await response.json()) as { outline: { slides: SlideOutline[] } };
      const updatedSlide = data.outline.slides.find((s) => s.id === slide.id);
      if (updatedSlide) {
        onSlideUpdate(updatedSlide);
      }
      return true;
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace("/signin");
        return false;
      }
      setVisualState((prev) => ({
        ...prev,
        imageError: toWorkspaceError(err, "Failed to attach image"),
      }));
      return false;
    }
  };

  const openMermaidModal = () => {
    setVisualState((prev) => ({
      ...prev,
      showMermaidModal: true,
      mermaidError: null,
      mermaidErrorRetry: null,
      mermaidCode: slide.mermaidDiagram?.code ?? prev.mermaidCode,
      mermaidType: slide.mermaidDiagram?.type ?? prev.mermaidType,
    }));
  };

  const closeMermaidModal = () => {
    setVisualState((prev) => ({
      ...prev,
      showMermaidModal: false,
      mermaidError: null,
      mermaidErrorRetry: null,
    }));
  };

  const openImagePicker = () => {
    setVisualState((prev) => ({ ...prev, showImagePicker: true }));
  };

  const closeImagePicker = () => {
    setVisualState((prev) => ({ ...prev, showImagePicker: false }));
  };

  // Render visual preview in read-only mode
  const renderVisualPreview = () => {
    if (!slide.mermaidDiagram && !slide.image) return null;

    return (
      <div className="mt-3 pt-3 border-t border-slate-100 space-y-3">
        {slide.mermaidDiagram && (
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="flex items-center justify-between px-3 py-2 border-b border-slate-100 bg-slate-50">
              <span className="text-xs font-medium text-slate-600 uppercase tracking-wide">
                Diagram ({slide.mermaidDiagram.type})
              </span>
              <div className="flex shrink-0 gap-1">
                <button
                  onClick={openMermaidModal}
                  className="rounded-md border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  Edit
                </button>
                <button
                  onClick={handleRemoveMermaid}
                  className="rounded-md border border-red-300 px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                >
                  Remove
                </button>
              </div>
            </div>
            <MermaidRenderer
              code={slide.mermaidDiagram.code}
              type={slide.mermaidDiagram.type}
              caption={slide.mermaidDiagram.caption}
            />
          </div>
        )}

        {slide.image && (
          <WikimediaImageDisplay
            image={slide.image}
            onChange={openImagePicker}
            onRemove={() => void handleImageSelect(null)}
          />
        )}

        {visualState.imageError && (
          <GenerationErrorAlert error={visualState.imageError} compact />
        )}
      </div>
    );
  };

  // Render visual controls in edit mode. Images are available on every slide;
  // Mermaid remains limited to diagram-friendly layouts.
  const renderVisualControls = () => {
    return (
      <div className="mt-3 pt-3 border-t border-slate-100 space-y-3">
        <div className="text-xs font-medium text-slate-500 uppercase tracking-wide">Visuals</div>

        {/* Mermaid Diagram Controls */}
        {(canHaveDiagram || slide.mermaidDiagram) && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-slate-700">Mermaid Diagram</span>
              {slide.mermaidDiagram && (
                <button
                  onClick={handleRemoveMermaid}
                  className="text-xs text-red-600 hover:text-red-800 underline"
                >
                  Remove
                </button>
              )}
            </div>

            {slide.mermaidDiagram ? (
              <div className="space-y-2">
                <MermaidRenderer
                  code={slide.mermaidDiagram.code}
                  type={slide.mermaidDiagram.type}
                  caption={slide.mermaidDiagram.caption}
                />
                <div className="flex gap-2">
                  <button
                    onClick={openMermaidModal}
                    className="flex-1 rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100"
                  >
                    Regenerate
                  </button>
                </div>
              </div>
            ) : (
              <button
                onClick={handleGenerateMermaid}
                disabled={visualState.mermaidGenerating || diagramGate.blocked}
                className="w-full flex items-center justify-center gap-2 rounded-md border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400"
              >
                {visualState.mermaidGenerating ? (
                  <>
                    <Spinner className="h-4 w-4" />
                    Generating diagram…
                  </>
                ) : (
                  quotaActionButtonLabel(quota, "aiCall", "Generate Diagram")
                )}
              </button>
            )}

            {diagramGate.blocked ? (
              <QuotaGateNotice gate={diagramGate} compact />
            ) : null}

            {visualState.mermaidError && (
              <GenerationErrorAlert
                error={visualState.mermaidError}
                onRetry={
                  visualState.mermaidErrorRetry === "generate" &&
                  visualState.mermaidError.code !== FREE_LIMIT_ZERO_CODE
                    ? () => void handleGenerateMermaid()
                    : undefined
                }
                retryDisabled={visualState.mermaidGenerating}
                compact
              />
            )}
          </div>
        )}

        {/* Slide Image Controls */}
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-slate-700">Slide Image</span>
            {slide.image && (
              <button
                onClick={() => handleImageSelect(null)}
                className="text-xs text-red-600 hover:text-red-800 underline"
              >
                Remove
              </button>
            )}
          </div>

          {slide.image ? (
            <WikimediaImageDisplay
              image={slide.image}
              onChange={openImagePicker}
              onRemove={() => void handleImageSelect(null)}
            />
          ) : (
            <button
              onClick={openImagePicker}
              className="w-full flex items-center justify-center gap-2 rounded-md border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
              </svg>
              Search, paste, or add a photo
            </button>
          )}
          {visualState.imageError && (
            <GenerationErrorAlert error={visualState.imageError} compact />
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      key={slide.id}
      data-slide-id={slide.id}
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
              {hasVisual && (
                <span className="rounded bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-700">
                  Has visual
                </span>
              )}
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

            {renderVisualControls()}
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

            {renderVisualPreview()}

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

      {/* Mermaid Modal */}
      {visualState.showMermaidModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50" onClick={closeMermaidModal}>
          <div
            className="w-full max-w-3xl max-h-[80vh] rounded-lg bg-white shadow-xl overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200">
              <h3 className="font-semibold text-slate-900">Mermaid Diagram</h3>
              <button onClick={closeMermaidModal} className="p-1 rounded hover:bg-slate-100" aria-label="Close">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Diagram Type</label>
                <select
                  value={visualState.mermaidType}
                  onChange={(e) => setVisualState((prev) => ({ ...prev, mermaidType: e.target.value }))}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
                >
                  <option value="flowchart">Flowchart</option>
                  <option value="sequenceDiagram">Sequence Diagram</option>
                  <option value="mindmap">Mindmap</option>
                  <option value="stateDiagram-v2">State Diagram</option>
                  <option value="timeline">Timeline</option>
                  <option value="classDiagram">Class Diagram</option>
                  <option value="erDiagram">ER Diagram</option>
                  <option value="pie">Pie Chart</option>
                  <option value="journey">User Journey</option>
                  <option value="gitGraph">Git Graph</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Mermaid Code</label>
                <textarea
                  value={visualState.mermaidCode}
                  onChange={(e) => setVisualState((prev) => ({ ...prev, mermaidCode: e.target.value }))}
                  className="w-full h-48 rounded-md border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
                  placeholder="Enter Mermaid diagram code..."
                  spellCheck={false}
                />
              </div>
              <MermaidRenderer
                code={visualState.mermaidCode}
                type={visualState.mermaidType}
              />
              {visualState.mermaidError && (
                <GenerationErrorAlert
                  error={visualState.mermaidError}
                  compact
                />
              )}
            </div>
            <div className="flex justify-end gap-2 px-4 py-3 border-t border-slate-200">
              <button onClick={closeMermaidModal} className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">
                Cancel
              </button>
              <button
                onClick={async () => {
                  try {
                    const response = await apiFetch(`/api/projects/${projectId}/visuals`, {
                      method: "POST",
                      body: JSON.stringify({
                        action: "generate-mermaid",
                        slideId: slide.id,
                        mermaidCode: visualState.mermaidCode,
                        mermaidType: visualState.mermaidType,
                      }),
                    });
                    const data = (await response.json()) as { outline: { slides: SlideOutline[] } };
                    const updatedSlide = data.outline.slides.find((s) => s.id === slide.id);
                    if (updatedSlide) {
                      onSlideUpdate(updatedSlide);
                    }
                    closeMermaidModal();
                  } catch (err) {
                    if (err instanceof ApiClientError && err.status === 401) {
                      router.replace("/signin");
                      return;
                    }
                    setVisualState((prev) => ({
                      ...prev,
                      mermaidError: toWorkspaceError(err, "Failed to save diagram"),
                      mermaidErrorRetry: null,
                    }));
                  }
                }}
                className="rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
              >
                Save Diagram
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Wikimedia Image Picker Modal */}
      {visualState.showImagePicker && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50" onClick={closeImagePicker}>
          <div
            className="w-full max-w-4xl max-h-[85vh] rounded-lg bg-white shadow-xl overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <WikimediaImagePicker
              projectId={projectId}
              searchContext={{
                title: slide.title,
                keyPoints: slide.keyPoints,
                suggestedVisual: slide.suggestedVisual,
                subject: projectSubject,
              }}
              initialQuery={buildImageSearchQuery({
                title: slide.title,
                keyPoints: slide.keyPoints,
                suggestedVisual: slide.suggestedVisual,
                subject: projectSubject,
              })}
              onSelect={handleImageSelect}
              onClose={closeImagePicker}
              currentImage={slide.image ?? undefined}
            />
          </div>
        </div>
      )}
    </div>
  );
}