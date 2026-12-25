"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Spinner } from "@/components/ui/spinner";
import { apiFetch, ApiClientError } from "@/lib/api/client";
import { OutlineSchema, type Outline, type SlideOutline, type LayoutType } from "@/lib/validation/outline-schema";
import { LAYOUT_TYPES, LAYOUT_LABELS } from "./layouts";
import { GenerationErrorAlert, toWorkspaceError, type WorkspaceError } from "./generation-error";
import { QuotaGateNotice } from "./quota-gate-notice";
import { FREE_LIMIT_ZERO_CODE } from "@/config/limit-copy";
import {
  quotaActionButtonLabel,
  quotaActionGate,
  type QuotaSnapshot,
} from "@/lib/limits/quota-display";

interface OutlineWithMeta extends Outline {
  id: string;
  approved: boolean;
  createdAt: string;
  generationProvider?: string | null;
  generationModel?: string | null;
}

type HistoryEntry = {
  id: string;
  title: string;
  slideCount: number;
  approved: boolean;
  createdAt: string;
  generationProvider?: string | null;
  generationModel?: string | null;
};

import { SlideItem } from "./slide-item";

interface OutlineTabProps {
  projectId: string;
  projectSubject?: string;
  /** Source names by ID, for readable citations. */
  /** Null until the sources are loaded. */
  sourceNames: Record<string, string> | null;
  outline: OutlineWithMeta | null;
  onApprove?: () => void;
  onOutlineChange?: (outline: OutlineWithMeta | null) => void;
  onHistoryChange?: (history: HistoryEntry[]) => void;
  quota?: QuotaSnapshot | null;
  onQuotaRefresh?: () => void;
}

function formatCitation(
  citation: SlideOutline["sourceCitations"][number],
  sourceNames: Record<string, string> | null,
): string {
  const { location, headingPath, sourceId } = citation;
  const place =
    location.kind === "page"
      ? `p. ${location.page}`
      : location.kind === "timestamp"
        ? formatTimestamp(location.seconds)
        : location.url.startsWith("file://")
          ? ""
          : location.url;
  // The ID is only useful once the source itself is gone.
  const name = sourceNames
    ? (sourceNames[sourceId] ?? `Removed source ${sourceId.slice(0, 8)}`)
    : "Source";
  return [name, place, headingPath.join(" > ")].filter(Boolean).join(", ");
}

function formatTimestamp(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}

function moveSlide(slides: SlideOutline[], fromIndex: number, toIndex: number): SlideOutline[] {
  const result = [...slides];
  const [removed] = result.splice(fromIndex, 1);
  result.splice(toIndex, 0, removed);
  return result.map((slide, index) => ({ ...slide, order: index }));
}

/**
 * Signature of the fields that "Save Edits" persists. Visuals are excluded
 * because attaching/removing a diagram or image saves immediately through the
 * visuals endpoint and must not mark the outline dirty.
 */
function outlineEditSignature(outline: OutlineWithMeta | null): string {
  if (!outline) return "";

  return JSON.stringify({
    title: outline.title,
    learningObjectives: outline.learningObjectives,
    slides: outline.slides.map((slide) => ({
      id: slide.id,
      order: slide.order,
      title: slide.title,
      layoutType: slide.layoutType,
      keyPoints: slide.keyPoints,
      suggestedVisual: slide.suggestedVisual ?? null,
      sourceCitations: slide.sourceCitations,
      estimatedMinutes: slide.estimatedMinutes,
    })),
  });
}

export const OutlineTab = ({ projectId, projectSubject, sourceNames, outline, onApprove, onOutlineChange, onHistoryChange, quota, onQuotaRefresh }: OutlineTabProps) => {
  const router = useRouter();
  const outlineGate = quotaActionGate(quota, "outline");

  const [pendingSlideDelete, setPendingSlideDelete] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [approving, setApproving] = useState(false);
  const [error, setError] = useState<WorkspaceError | null>(null);
  const [errorRetry, setErrorRetry] = useState<"generate" | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Dirty tracking compares the editable outline fields against the last
  // snapshot that was generated, loaded, approved, or explicitly saved.
  // The snapshot carries the outline id so loading a history version resets
  // cleanliness without an effect.
  const [savedSnapshot, setSavedSnapshot] = useState(() => ({
    id: outline?.id ?? null,
    signature: outlineEditSignature(outline),
  }));
  const [showSavedBadge, setShowSavedBadge] = useState(false);

  const currentOutlineId = outline?.id ?? null;
  const currentSignature = outlineEditSignature(outline);
  const savedSignature =
    savedSnapshot.id === currentOutlineId
      ? savedSnapshot.signature
      : currentSignature;
  const isDirty = outline !== null && currentSignature !== savedSignature;
  const showSaved =
    showSavedBadge && savedSnapshot.id === currentOutlineId && !isDirty;

  const markSaved = (next: OutlineWithMeta | null) => {
    setSavedSnapshot({
      id: next?.id ?? null,
      signature: outlineEditSignature(next),
    });
  };

  // Editing state
  const [editingSlideId, setEditingSlideId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editKeyPoints, setEditKeyPoints] = useState<string[]>([]);
  const [editLayout, setEditLayout] = useState<LayoutType>("Definition");

  // The workspace owns the active outline so the History "Load" action can
  // update this editor immediately. Edits are pushed back up with this helper.
  const updateOutline = (next: OutlineWithMeta) => {
    onOutlineChange?.(next);
  };

  const updateSlide = (slide: SlideOutline) => {
    if (!outline) return;
    updateOutline({
      ...outline,
      slides: outline.slides.map((s) => (s.id === slide.id ? slide : s)),
    });
  };

  const handleGenerate = async () => {
    if (generating) return;
    if (outlineGate.blocked) {
      setError({
        message: outlineGate.message ?? "Outline generation is unavailable.",
        code: outlineGate.zero ? FREE_LIMIT_ZERO_CODE : "QUOTA_EXCEEDED",
      });
      setErrorRetry(null);
      return;
    }
    setError(null);
    setErrorRetry(null);
    setGenerating(true);

    try {
      const response = await apiFetch(`/api/projects/${projectId}/outline`, {
        method: "POST",
        body: JSON.stringify({}),
      });

      const data = (await response.json()) as { outline?: unknown; history?: unknown[] };
      if (!data.outline) throw new Error("No outline returned.");

      const parsed = OutlineSchema.safeParse(data.outline);
      if (!parsed.success) throw new Error("Generated outline failed validation.");

      const outlineWithMeta = {
        ...parsed.data,
        id: (data.outline as Record<string, unknown>).id as string,
        approved: (data.outline as Record<string, unknown>).approved as boolean,
        createdAt: (data.outline as Record<string, unknown>).createdAt as string,
        generationProvider: (data.outline as Record<string, unknown>).generationProvider as string | undefined,
        generationModel: (data.outline as Record<string, unknown>).generationModel as string | undefined,
      };
      updateOutline(outlineWithMeta);
      markSaved(outlineWithMeta);
      setShowSavedBadge(false);

      if (Array.isArray(data.history)) {
        onHistoryChange?.(data.history as HistoryEntry[]);
      }
      onQuotaRefresh?.();
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace("/signin");
        return;
      }
      const workspaceError = toWorkspaceError(err, "Failed to generate outline.");
      setError(workspaceError);
      if (
        workspaceError.code === FREE_LIMIT_ZERO_CODE ||
        workspaceError.code === "QUOTA_EXCEEDED"
      ) {
        onQuotaRefresh?.();
      }
      setErrorRetry(
        workspaceError.code === FREE_LIMIT_ZERO_CODE ? null : "generate",
      );
    } finally {
      setGenerating(false);
    }
  };

  const handleApprove = async () => {
    if (approving || !outline) return;
    setError(null);
    setErrorRetry(null);
    setApproving(true);

    try {
      const response = await apiFetch(`/api/projects/${projectId}/outline`, {
        method: "PUT",
        body: JSON.stringify({ action: "approve" }),
      });

      const data = (await response.json()) as { outline?: unknown; message?: string };
      if (data.outline) {
        const parsed = OutlineSchema.safeParse(data.outline);
        if (parsed.success) {
          const outlineWithMeta = {
            ...parsed.data,
            id: (data.outline as Record<string, unknown>).id as string,
            approved: (data.outline as Record<string, unknown>).approved as boolean,
            createdAt: (data.outline as Record<string, unknown>).createdAt as string,
            generationProvider: (data.outline as Record<string, unknown>).generationProvider as string | undefined,
            generationModel: (data.outline as Record<string, unknown>).generationModel as string | undefined,
          };
          updateOutline(outlineWithMeta);
          markSaved(outlineWithMeta);
          setShowSavedBadge(false);
          onApprove?.();
        }
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace("/signin");
        return;
      }
      setError(toWorkspaceError(err, "Failed to approve outline."));
      setErrorRetry(null);
    } finally {
      setApproving(false);
    }
  };

  const handleSaveEdits = async () => {
    if (saving || !outline) return;
    setSaveError(null);
    setSaving(true);

    try {
      const response = await apiFetch(`/api/projects/${projectId}/outline`, {
        method: "PUT",
        body: JSON.stringify({ action: "save-edits", outline }),
      });

      const data = (await response.json()) as { outline?: unknown; message?: string };
      if (!data.outline) {
        throw new Error("The server did not return the saved outline.");
      }

      const parsed = OutlineSchema.safeParse(data.outline);
      if (!parsed.success) {
        throw new Error("The saved outline response was invalid.");
      }

      const outlineWithMeta = {
        ...parsed.data,
        id: (data.outline as Record<string, unknown>).id as string,
        approved: (data.outline as Record<string, unknown>).approved as boolean,
        createdAt: (data.outline as Record<string, unknown>).createdAt as string,
        generationProvider: (data.outline as Record<string, unknown>).generationProvider as string | undefined,
        generationModel: (data.outline as Record<string, unknown>).generationModel as string | undefined,
      };
      updateOutline(outlineWithMeta);
      markSaved(outlineWithMeta);
      setShowSavedBadge(true);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace("/signin");
        return;
      }
      setSaveError(err instanceof Error ? err.message : "Failed to save edits.");
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (slide: SlideOutline) => {
    setEditingSlideId(slide.id);
    setEditTitle(slide.title);
    setEditKeyPoints([...slide.keyPoints]);
    setEditLayout(slide.layoutType);
  };

  const saveEdit = () => {
    if (!editingSlideId || !outline) return;
    updateOutline({
      ...outline,
      slides: outline.slides.map((slide) =>
        slide.id === editingSlideId
          ? { ...slide, title: editTitle, keyPoints: editKeyPoints, layoutType: editLayout }
          : slide
      ),
    });
    setEditingSlideId(null);
  };

  const cancelEdit = () => {
    setEditingSlideId(null);
  };

  const addKeyPoint = () => {
    if (editKeyPoints.length < 5) {
      setEditKeyPoints([...editKeyPoints, ""]);
    }
  };

  const removeKeyPoint = (index: number) => {
    setEditKeyPoints(editKeyPoints.filter((_, i) => i !== index));
  };

  const updateKeyPoint = (index: number, value: string) => {
    setEditKeyPoints(editKeyPoints.map((k, i) => (i === index ? value : k)));
  };

  const addSlide = () => {
    if (!outline) return;
    const newSlide: SlideOutline = {
      id: `slide-${Date.now()}`,
      order: outline.slides.length,
      title: "New Slide",
      layoutType: "Definition",
      keyPoints: ["Add your key points here"],
      sourceCitations: [],
      estimatedMinutes: 3,
    };
    updateOutline({
      ...outline,
      slides: [...outline.slides, newSlide],
    });
  };

  const deleteSlide = (slideId: string) => {
    if (!outline || outline.slides.length <= 1) return;
    setPendingSlideDelete(slideId);
  };

  const performDeleteSlide = (slideId: string) => {
    if (!outline) return;
    setPendingSlideDelete(null);
    updateOutline({
      ...outline,
      slides: outline.slides
        .filter((s) => s.id !== slideId)
        .map((slide, index) => ({ ...slide, order: index })),
    });
  };

  const moveUp = (index: number) => {
    if (!outline || index === 0) return;
    updateOutline({
      ...outline,
      slides: moveSlide(outline.slides, index, index - 1),
    });
  };

  const moveDown = (index: number) => {
    if (!outline || index === outline.slides.length - 1) return;
    updateOutline({
      ...outline,
      slides: moveSlide(outline.slides, index, index + 1),
    });
  };

  if (!outline) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
        <svg className="w-16 h-16 text-slate-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
        </svg>
        <h3 className="mt-4 text-base font-semibold text-slate-900">No outline yet</h3>
        <p className="mt-2 text-sm text-slate-600 max-w-md">
          Generate an outline from your sources and intake, or load a previous version from History.
        </p>
        {outlineGate.blocked ? (
          <QuotaGateNotice gate={outlineGate} className="mt-4 w-full max-w-md text-left" />
        ) : null}
        {error ? (
          <GenerationErrorAlert
            error={error}
            onRetry={errorRetry === "generate" ? () => void handleGenerate() : undefined}
            retryDisabled={generating}
            className="mt-4 w-full max-w-md text-left"
          />
        ) : null}
        <div className="mt-6 flex gap-3">
          <button
            onClick={handleGenerate}
            disabled={generating || outlineGate.blocked}
            className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600"
          >
            {generating ? (
              <Spinner />
            ) : (
              quotaActionButtonLabel(quota, "outline", "Generate Outline")
            )}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <ConfirmDialog
        open={pendingSlideDelete !== null}
        title="Delete slide"
        description="Delete this slide from the outline? You can restore an earlier outline from History."
        confirmLabel="Delete slide"
        onCancel={() => setPendingSlideDelete(null)}
        onConfirm={() => pendingSlideDelete && performDeleteSlide(pendingSlideDelete)}
      />
      {error ? (
        <GenerationErrorAlert
          error={error}
          onRetry={errorRetry === "generate" ? () => void handleGenerate() : undefined}
          retryDisabled={generating}
          className="m-4"
        />
      ) : null}

      <div className="flex shrink-0 flex-col gap-2 border-b border-slate-200 px-4 py-2.5 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="min-w-0 flex-1">
          <h2
            className="line-clamp-2 text-base font-semibold leading-snug text-slate-900"
            title={outline.title}
          >
            {outline.title}
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            {outline.slides.length} slides · {outline.learningObjectives.length} learning objectives
            {outline.approved ? " · Approved" : ""}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2 sm:pt-0.5">
          {!outline.approved ? (
            <button
              onClick={handleApprove}
              disabled={approving}
              className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-emerald-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600 sm:w-auto"
            >
              {approving ? <Spinner className="h-3.5 w-3.5" /> : "Approve Outline"}
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-100 px-3 py-1.5 text-sm font-medium text-emerald-800">
              <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true">
                <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
              </svg>
              Approved
            </span>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4 space-y-4">
        {outline.learningObjectives.length > 0 && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <h3 className="font-medium text-slate-900">Learning Objectives</h3>
            <ul className="mt-2 space-y-1">
              {outline.learningObjectives.map((obj, i) => (
                <li key={i} className="text-sm text-slate-700 flex items-start gap-2">
                  <span className="shrink-0 text-slate-600">•</span>
                  {obj}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="space-y-3">
          {outline.slides.map((slide, index) => (
            <SlideItem
              key={slide.id}
              slide={slide}
              index={index}
              isEditing={editingSlideId === slide.id}
              editTitle={editTitle}
              editKeyPoints={editKeyPoints}
              editLayout={editLayout}
              LAYOUT_TYPES={LAYOUT_TYPES}
              LAYOUT_LABELS={LAYOUT_LABELS}
              onStartEdit={startEdit}
              onSaveEdit={saveEdit}
              onCancelEdit={cancelEdit}
              onMoveUp={moveUp}
              onMoveDown={moveDown}
              onDeleteSlide={deleteSlide}
              onAddKeyPoint={addKeyPoint}
              onRemoveKeyPoint={removeKeyPoint}
              onUpdateKeyPoint={updateKeyPoint}
              onUpdateEditTitle={setEditTitle}
              onUpdateEditLayout={setEditLayout}
              canMoveUp={index > 0}
              canMoveDown={index < outline.slides.length - 1}
              canDelete={outline.slides.length > 1}
              formatCitation={(citation) => formatCitation(citation, sourceNames)}
              projectId={projectId}
              projectSubject={projectSubject}
              onSlideUpdate={updateSlide}
              quota={quota}
              onQuotaRefresh={onQuotaRefresh}
            />
          ))}
        </div>

        <div className="flex justify-center border-t border-slate-200 pt-4">
          <button
            onClick={addSlide}
            className="inline-flex items-center gap-2 rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            Add Slide
          </button>
        </div>
      </div>

      <div className="shrink-0 border-t border-slate-200 bg-white px-4 py-2.5">
        <div className="flex flex-wrap items-center justify-end gap-3">
          {saveError && (
            <p role="alert" className="mr-auto text-sm text-red-700">
              {saveError}
            </p>
          )}
          {showSaved && (
            <span
              role="status"
              className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-3 py-1.5 text-sm font-medium text-emerald-800"
            >
              <svg className="h-3.5 w-3.5" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true">
                <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
              </svg>
              Saved
            </span>
          )}
          <button
            onClick={handleSaveEdits}
            disabled={!isDirty || saving}
            title={!isDirty ? "No unsaved changes" : undefined}
            className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600"
          >
            {saving ? <Spinner /> : "Save Edits"}
          </button>
        </div>
      </div>
    </div>
  );
};