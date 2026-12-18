"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { StatusChip } from "@/components/ui/status-chip";
import { Spinner } from "@/components/ui/spinner";
import { apiFetch, ApiClientError } from "@/lib/api/client";
import { messageError, toWorkspaceError, type WorkspaceError } from "./generation-error";
import { FREE_LIMIT_ZERO_CODE } from "@/config/limit-copy";
import {
  quotaActionGate,
  type QuotaSnapshot,
} from "@/lib/limits/quota-display";
import type { Slide, DeckWithMeta } from "@/lib/validation/slide-schema";
import { SlideDeckSchema } from "@/lib/validation/slide-schema";
import type { SlideGenerationProgress } from "@/lib/projects/progress";
import type { SlideTheme } from "@/lib/validation/theme-schema";
import {
  DEFAULT_SLIDE_THEME_ID,
  resolveSlideTheme,
} from "@/lib/design/slide-themes";
import { ThemeControls } from "./theme-controls";
import { SlideCanvas } from "./slide-canvas";
import {
  boxesForSlide,
  makeTextBox,
  planDiagramMove,
  planRemoteImageMove,
  planTextBoxMove,
  MAX_BOXES,
} from "@/lib/slides/boxes";
import type { SlideBox } from "@/lib/validation/slide-schema";
import { SlideEditorForm } from "./slide-editor-form";
import { useSlideImage } from "./use-slide-image";
import { useDeckExport } from "./use-deck-export";
import { ExportProgressBar } from "./export-progress-bar";
import { isEditableTarget } from "@/lib/images/client-image";
import {
  restoreEditableFields,
  type DeckHistory,
  pushHistory,
  takeUndo,
  takeRedo,
  emptyHistory,
} from "@/lib/slides/deck-history";
import { SlidePassages } from "./slide-passages";
import { useSlidePassages } from "./use-slide-passages";
import { SlideList } from "./slide-list";
import { SlideRegeneratePanel } from "./slide-regenerate-panel";
import { SlideGenerationProgressView } from "./slide-generation-progress";



interface SlidesTabProps {
  onGoToOutline?: () => void;
  onGenerateSlides?: () => void;
  /** Hands the project header a stable way to save and export this deck. */
  onExportApi?: (api: { run: () => void; exporting: boolean }) => void;
  projectId: string;
  projectSubject: string;
  projectThemeId: string | null;
  projectCustomTheme: SlideTheme | null;
  deck: DeckWithMeta | null;
  locked: boolean;
  active: boolean;
  onDeckChange: (deck: DeckWithMeta | null) => void;
  onThemeChange: (themeId: string, customTheme: SlideTheme | null) => void;
  slideGeneration: SlideGenerationProgress | null;
  progressNow: number;
  quota?: QuotaSnapshot | null;
  onQuotaRefresh?: () => void;
}

interface SavedSnapshot {
  versionId: string | null;
  signature: string;
}


const AUTOSAVE_DELAY_MS = 900;

function slideEditSignature(slide: Slide): unknown {
  return {
    id: slide.id,
    order: slide.order,
    layout: slide.layout,
    title: slide.title,
    subtitle: slide.subtitle ?? null,
    bullets: slide.bullets,
    leftColumn: slide.leftColumn ?? null,
    rightColumn: slide.rightColumn ?? null,
    table: slide.table ?? null,
    equation: slide.equation ?? null,
    mermaidCode: slide.mermaidCode ?? null,
    mermaidType: slide.mermaidType ?? null,
    image: slide.image ?? null,
    storedImage: slide.storedImage
      ? { ...slide.storedImage, displayUrl: undefined }
      : null,
    visualPreference: slide.visualPreference ?? null,
    visual: slide.visual?.activeMode ?? null,
    speakerNotes: slide.speakerNotes ?? null,
    boxes: slide.boxes ?? null,
    citations: slide.citations,
    estimatedMinutes: slide.estimatedMinutes,
  };
}

function deckEditSignature(deck: DeckWithMeta | null): string {
  if (!deck) return "";
  return JSON.stringify({
    versionId: deck.versionId,
    title: deck.title,
    subtitle: deck.subtitle ?? null,
    slides: deck.slides.map(slideEditSignature),
  });
}

export function SlidesTab({
  onGoToOutline,
  onGenerateSlides,
  onExportApi,
  projectId,
  projectSubject,
  projectThemeId,
  projectCustomTheme,
  deck,
  locked,
  active,
  onDeckChange,
  onThemeChange,
  slideGeneration,
  progressNow,
  quota,
  onQuotaRefresh,
}: SlidesTabProps) {
  const router = useRouter();
  const regenGate = quotaActionGate(quota, "regen");

  const [selectedSlideId, setSelectedSlideId] = useState<string | null>(null);


  // Theme selection is controlled by the parent via props so the dropdown,
  // preview, and server always agree. Local state would need a sync effect
  // which triggers cascading re-renders.
  const themeId = projectThemeId ?? DEFAULT_SLIDE_THEME_ID;
  const customTheme = projectCustomTheme;
  const [instruction, setInstruction] = useState("");
  const [regenerating, setRegenerating] = useState(false);
  const [regenError, setRegenError] = useState<WorkspaceError | null>(null);
  const [regenNotice, setRegenNotice] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState<SavedSnapshot>(() => ({
    versionId: deck?.versionId ?? null,
    signature: deckEditSignature(deck),
  }));
  const savedRef = useRef(savedSnapshot);


  const latestDeckRef = useRef<DeckWithMeta | null>(deck);
  const historyRef = useRef<DeckHistory>(emptyHistory());
  const [historySize, setHistorySize] = useState({ undo: 0, redo: 0 });
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  useEffect(() => {
    latestDeckRef.current = deck;
  }, [deck]);

  const markSaved = useCallback((next: DeckWithMeta) => {
    const snapshot: SavedSnapshot = {
      versionId: next.versionId,
      signature: deckEditSignature(next),
    };
    savedRef.current = snapshot;
    setSavedSnapshot(snapshot);
  }, []);

  useEffect(() => {
    if (!deck) return;
    if (savedRef.current.versionId === deck.versionId) return;
    markSaved(deck);
  }, [deck, markSaved]);

  const selectedSlide = deck?.slides.find((slide) => slide.id === selectedSlideId) ?? deck?.slides[0] ?? null;

  const syncHistorySize = useCallback(() => {
    setHistorySize({
      undo: historyRef.current.past.length,
      redo: historyRef.current.future.length,
    });
  }, []);

  const updateSlide = useCallback(
    (slideId: string, patch: Partial<Slide>) => {
      const current = latestDeckRef.current;
      if (!current) return;

      historyRef.current = pushHistory(historyRef.current, current, slideId);
      syncHistorySize();

      const next: DeckWithMeta = {
        ...current,
        versionId: current.versionId,
        createdAt: current.createdAt,
        generationProvider: current.generationProvider,
        generationModel: current.generationModel,
        slideCount: current.slides.length,
        slides: current.slides.map((slide) =>
          slide.id === slideId ? { ...slide, ...patch } : slide,
        ),
      };

      latestDeckRef.current = next;
      onDeckChange(next);
    },
    [onDeckChange, syncHistorySize],
  );

  const applyHistoryStep = useCallback(
    (direction: "undo" | "redo") => {
      const current = latestDeckRef.current;
      if (!current) return;
      const step =
        direction === "undo"
          ? takeUndo(historyRef.current, current)
          : takeRedo(historyRef.current, current);
      if (!step) return;

      historyRef.current = step.history;
      // Images are owned by the server, so undo never rewinds an upload.
      const next = restoreEditableFields(step.deck, current);
      latestDeckRef.current = next;
      onDeckChange(next);
      syncHistorySize();
    },
    [onDeckChange, syncHistorySize],
  );

  // A different deck version (regeneration, history restore) starts fresh.
  const deckVersionId = deck?.versionId ?? null;
  useEffect(() => {
    historyRef.current = emptyHistory();
    syncHistorySize();
  }, [deckVersionId, syncHistorySize]);

  const slideImage = useSlideImage(
    projectId,
    selectedSlide?.id ?? null,
    updateSlide,
    () => router.replace("/signin"),
  );

  const performSave = useCallback(async (): Promise<boolean> => {
    const current = latestDeckRef.current;
    if (!current) return true;

    const signature = deckEditSignature(current);
    if (savedRef.current.versionId === current.versionId && savedRef.current.signature === signature) {
      setSaveError(null);
      return true;
    }

    if (current.slides.some((slide) => !slide.title.trim())) {
      setSaveError("Every slide needs a title before it can be saved.");
      return false;
    }

    setSaving(true);
    setSaveError(null);

    try {
      await apiFetch(`/api/projects/${projectId}/slides`, {
        method: "PUT",
        body: JSON.stringify({
          action: "save-edits",
          deck: current,
        }),
      });

      markSaved(current);
      return true;
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) {
        router.replace("/signin");
        return false;
      }
      setSaveError(error instanceof Error ? error.message : "Autosave failed. Try again.");
      return false;
    } finally {
      setSaving(false);
    }
  }, [markSaved, projectId, router]);

  const saveQueueRef = useRef<Promise<boolean>>(Promise.resolve(true));
  const saveCurrentDeck = useCallback((): Promise<boolean> => {
    const run = saveQueueRef.current.then(performSave, performSave);
    saveQueueRef.current = run.catch(() => false);
    return run;
  }, [performSave]);

  const currentSignature = deckEditSignature(deck);
  const isDirty =
    deck !== null &&
    savedSnapshot.versionId === deck.versionId &&
    currentSignature !== savedSnapshot.signature;

  useEffect(() => {
    if (!active || !deck || !isDirty) return;

    const timer = setTimeout(() => {
      void saveCurrentDeck();
    }, AUTOSAVE_DELAY_MS);

    return () => clearTimeout(timer);
  }, [active, isDirty, deck, saveCurrentDeck]);

  const wasActiveRef = useRef(active);
  useEffect(() => {
    if (wasActiveRef.current && !active) {
      void saveCurrentDeck();
    }
    wasActiveRef.current = active;
  }, [active, saveCurrentDeck]);

  useEffect(() => {
    if (!active) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      if (isEditableTarget(event.target)) return;
      const key = event.key.toLowerCase();
      if (key === "z" && !event.shiftKey) {
        event.preventDefault();
        applyHistoryStep("undo");
      } else if (key === "y" || (key === "z" && event.shiftKey)) {
        event.preventDefault();
        applyHistoryStep("redo");
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, applyHistoryStep]);

  const { exporting, progress: exportProgress, run: runExport } = useDeckExport({
    projectId,
    deck,
    onNotice: setExportNotice,
    onUnauthorized: () => router.replace("/signin"),
  });

  const exportRunRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    exportRunRef.current = () => {
      void saveCurrentDeck().then((saved) => {
        if (saved) void runExport();
      });
    };
  });
  useEffect(() => {
    onExportApi?.({ run: () => exportRunRef.current(), exporting });
  }, [exporting, onExportApi]);

  const {
    passages,
    loading: passagesLoading,
    error: passagesError,
    hasCitations,
    reload: reloadPassages,
  } = useSlidePassages(projectId, selectedSlide);

  const handleSelectSlide = (slideId: string) => {
    setSelectedSlideId(slideId);
    setSelectedBoxId(null);
    setInstruction("");
    setRegenError(null);
    setRegenNotice(null);
  };

  const [selectedBoxId, setSelectedBoxId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [moveNotice, setMoveNotice] = useState<string | null>(null);

  const handleDeleteBox = (boxId: string) => {
    if (!selectedSlide) return;
    const boxes = boxesForSlide(selectedSlide);
    const box = boxes.find((candidate) => candidate.id === boxId);
    if (!box) return;
    const patch: Partial<Slide> = {
      boxes: boxes.filter((candidate) => candidate.id !== boxId),
    };
    if (box.kind === "body") patch.bullets = [];
    if (box.kind === "left") patch.leftColumn = [];
    if (box.kind === "right") patch.rightColumn = [];
    if (box.kind === "equation") patch.equation = undefined;
    if (box.kind === "table") patch.table = undefined;
    setSelectedBoxId(null);
    if (box.kind === "visual") {
      if (selectedSlide.storedImage) {
        void slideImage.remove();
        updateSlide(selectedSlide.id, { boxes: patch.boxes });
        return;
      }
      patch.image = undefined;
      patch.mermaidCode = undefined;
      patch.mermaidType = undefined;
      patch.visual = undefined;
      patch.visualPreference = undefined;
    }
    updateSlide(selectedSlide.id, patch);
  };

  const handleAddTextBox = () => {
    if (!selectedSlide) return;
    const boxes = boxesForSlide(selectedSlide);
    if (boxes.length >= MAX_BOXES) return;
    const box = makeTextBox();
    updateSlide(selectedSlide.id, { boxes: [...boxes, box] });
    setSelectedBoxId(box.id);
  };

  const moveStoredImage = async (source: Slide, target: Slide) => {
    const stored = source.storedImage;
    if (!stored?.displayUrl) {
      setMoveNotice("This image is not ready to move yet. Try again in a moment.");
      return;
    }
    const sourceEndpoint = `/api/projects/${projectId}/slides/${encodeURIComponent(source.id)}/image`;
    const targetEndpoint = `/api/projects/${projectId}/slides/${encodeURIComponent(target.id)}/image`;
    try {
      const blob = await (await fetch(stored.displayUrl)).blob();
      const form = new FormData();
      form.set("file", new File([blob], "moved-image", { type: stored.contentType }));
      form.set("source", "upload");
      const response = await apiFetch(targetEndpoint, { method: "POST", body: form });
      const body = (await response.json()) as { slide?: Slide };
      if (!body.slide) throw new Error("The server returned no slide.");
      await apiFetch(sourceEndpoint, { method: "DELETE" });
      const slot = boxesForSlide(source).find((box) => box.kind === "visual");
      updateSlide(target.id, {
        storedImage: body.slide.storedImage,
        image: undefined,
        visualPreference: "image",
        visual: { activeMode: "image" },
        boxes: [
          ...boxesForSlide({ ...target, storedImage: body.slide.storedImage }).filter((box) => box.kind !== "visual"),
          ...(slot ? [slot] : []),
        ],
      });
      updateSlide(source.id, {
        storedImage: undefined,
        visual: undefined,
        visualPreference: undefined,
        boxes: boxesForSlide(source).filter((box) => box.kind !== "visual"),
      });
      setMoveNotice(`Moved the image to slide ${target.order + 1}.`);
    } catch {
      setMoveNotice("The image could not be moved. It is still on this slide.");
    }
  };

  const handleDropOnSlide = (boxId: string, targetId: string) => {
    if (!deck || !selectedSlide || targetId === selectedSlide.id) return;
    const target = deck.slides.find((slide) => slide.id === targetId);
    if (!target) return;
    const box = boxesForSlide(selectedSlide).find((candidate) => candidate.id === boxId);
    if (!box) return;
    setMoveNotice(null);

    if (box.kind === "visual") {
      if (selectedSlide.storedImage) {
        void moveStoredImage(selectedSlide, target);
        return;
      }
      const plan = selectedSlide.mermaidCode?.trim()
        ? planDiagramMove(selectedSlide, target)
        : planRemoteImageMove(selectedSlide, target);
      if (!plan) return;
      updateSlide(selectedSlide.id, plan.source);
      updateSlide(target.id, plan.target);
      setMoveNotice(`Moved to slide ${target.order + 1}.`);
      return;
    }
    const plan = planTextBoxMove(selectedSlide, target, boxId);
    if (!plan) {
      setMoveNotice("There is no text in this box to move.");
      return;
    }
    updateSlide(selectedSlide.id, plan.source);
    updateSlide(target.id, plan.target);
    setSelectedBoxId(null);
    setMoveNotice(`Moved to slide ${target.order + 1}.`);
  };

  const handleSlideChange = (patch: Partial<Slide>) => {
    if (!selectedSlide) return;
    // A new layout starts from that layout's default arrangement.
    updateSlide(
      selectedSlide.id,
      patch.layout && patch.layout !== selectedSlide.layout
        ? { ...patch, boxes: undefined }
        : patch,
    );
  };

  const handleRegenerate = async () => {
    if (!selectedSlide || !instruction.trim() || regenerating) return;
    if (regenGate.blocked) {
      setRegenError({
        message: regenGate.message ?? "Slide regeneration is unavailable.",
        code: regenGate.zero ? FREE_LIMIT_ZERO_CODE : "QUOTA_EXCEEDED",
      });
      return;
    }

    const targetId = selectedSlide.id;
    setRegenerating(true);
    setRegenError(null);
    setRegenNotice(null);

    try {
      const saved = await saveCurrentDeck();
      if (!saved) {
        setRegenError(
          messageError("Your edits could not be saved. Fix the save error before regenerating."),
        );
        return;
      }

      const response = await apiFetch(`/api/projects/${projectId}/slides`, {
        method: "PUT",
        body: JSON.stringify({
          action: "regenerate-slide",
          slideId: targetId,
          instruction: instruction.trim(),
        }),
      });

      const data = (await response.json()) as {
        deck?: unknown;
        provider?: string;
        model?: string;
        passagesUsed?: number;
      };

      const parsed = SlideDeckSchema.safeParse(data.deck);
      if (!parsed.success) {
        throw new Error("The regenerated deck response was invalid.");
      }

      const regeneratedSlide = parsed.data.slides.find(
        (slide) => slide.id === targetId,
      );
      if (!regeneratedSlide) {
        throw new Error("The regenerated slide was missing from the response.");
      }

      const latest = latestDeckRef.current;
      if (!latest) {
        throw new Error("The active deck is no longer available.");
      }

      const next: DeckWithMeta = {
        ...latest,
        versionId: latest.versionId,
        createdAt: latest.createdAt,
        generationProvider: latest.generationProvider,
        generationModel: latest.generationModel,
        slideCount: latest.slides.length,
        slides: latest.slides.map((slide) =>
          slide.id === targetId ? regeneratedSlide : slide,
        ),
      };

      latestDeckRef.current = next;
      onDeckChange(next);
      markSaved(next);
      setInstruction("");

      const providerLabel =
        data.provider && data.model
          ? ` with ${data.provider} (${data.model})`
          : "";
      setRegenNotice(
        `Slide regenerated${providerLabel} from ${data.passagesUsed ?? 0} source passages.`,
      );
      onQuotaRefresh?.();
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) {
        router.replace("/signin");
        return;
      }
      const workspaceError = toWorkspaceError(error, "Failed to regenerate slide.");
      setRegenError(workspaceError);
      if (
        workspaceError.code === FREE_LIMIT_ZERO_CODE ||
        workspaceError.code === "QUOTA_EXCEEDED"
      ) {
        onQuotaRefresh?.();
      }
    } finally {
      setRegenerating(false);
    }
  };

  const activeTheme = resolveSlideTheme(themeId, customTheme);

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

  if (!deck) {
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

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden xl:flex-row">
      <SlideList
        slides={deck.slides}
        selectedId={selectedSlide?.id ?? null}
        onSelect={handleSelectSlide}
        dropTargetId={dropTargetId}
      />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="border-b border-slate-200 bg-white px-4 py-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <p className="text-sm text-slate-600">
              {selectedSlide ? (
                <>
                  Slide {selectedSlide.order + 1} of {deck.slides.length}
                </>
              ) : (
                "Select a slide"
              )}
            </p>

            <ThemeControls
              projectId={projectId}
              themeId={themeId}
              customTheme={customTheme}
              onThemeChange={onThemeChange}
            />

            <div className="ml-auto flex items-center gap-2">
              <>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => applyHistoryStep("undo")}
                    disabled={historySize.undo === 0}
                    aria-label="Undo"
                    title="Undo (Ctrl+Z)"
                  >
                    Undo
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => applyHistoryStep("redo")}
                    disabled={historySize.redo === 0}
                    aria-label="Redo"
                    title="Redo (Ctrl+Y)"
                  >
                    Redo
                  </Button>
                </>
              {saving ? (
                <span className="flex items-center gap-1.5 text-xs text-slate-600">
                  <Spinner className="h-3.5 w-3.5" />
                  Saving…
                </span>
              ) : saveError ? (
                <StatusChip tone="error">Autosave failed</StatusChip>
              ) : isDirty ? (
                <StatusChip tone="neutral">Unsaved changes</StatusChip>
              ) : (
                <StatusChip tone="success">Saved</StatusChip>
              )}
            </div>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="space-y-4 p-4">
            {slideGeneration && (
              <div
                role="status"
                className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3"
              >
                <SlideGenerationProgressView
                  progress={slideGeneration}
                  now={progressNow}
                />
              </div>
            )}

            {saveError && (
              <Alert
                tone="error"
                action={
                  <button
                    type="button"
                    onClick={() => void saveCurrentDeck()}
                    className="font-medium underline underline-offset-4"
                  >
                    Retry save
                  </button>
                }
              >
                {saveError}
              </Alert>
            )}

            {selectedSlide ? (
              <>
                {exportProgress || exportNotice ? (
                  <div className="space-y-2">
                    <ExportProgressBar progress={exportProgress} />
                    {exportNotice ? (
                      <Alert
                        tone={
                          !exportNotice.startsWith("Exported")
                            ? "error"
                            : /warning/i.test(exportNotice)
                              ? "warning"
                              : "success"
                        }
                        onDismiss={() => setExportNotice(null)}
                      >
                        {exportNotice}
                      </Alert>
                    ) : null}
                  </div>
                ) : null}

                <p className="text-xs text-slate-500">
                  Click text to edit it. Changes save automatically.
                </p>

                <>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleAddTextBox}
                        className="rounded-md border border-slate-300 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        + Text box
                      </button>
                      <span className="text-xs text-slate-500">
                        Drag to move, drag handles to resize. Drop a box on a
                        slide in the list to move it there.
                      </span>
                    </div>
                    {moveNotice ? (
                      <p role="status" className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                        {moveNotice}
                      </p>
                    ) : null}
                    <SlideCanvas
                      slide={selectedSlide}
                      theme={activeTheme}
                      pendingImage={slideImage.pending}
                      selectedBoxId={selectedBoxId}
                      onSelectBox={setSelectedBoxId}
                      onBoxesChange={(boxes: SlideBox[]) => handleSlideChange({ boxes })}
                      onSlidePatch={handleSlideChange}
                      onHoverSlide={setDropTargetId}
                      onDropOnSlide={handleDropOnSlide}
                      onDeleteBox={handleDeleteBox}
                    />
                  </>

                  <SlideEditorForm
                    key={`${deck.deckId}:${selectedSlide.id}`}
                    projectId={projectId}
                    projectSubject={projectSubject}
                    slide={selectedSlide}
                    onChange={handleSlideChange}
                    imageController={slideImage}
                  />

<SlideRegeneratePanel
                  instruction={instruction}
                  onInstructionChange={setInstruction}
                  regenerating={regenerating}
                  regenError={regenError}
                  regenNotice={regenNotice}
                  regenGate={regenGate}
                  quota={quota}
                  onRegenerate={() => void handleRegenerate()}
                />

                <SlidePassages
                  passages={passages}
                  loading={passagesLoading}
                  error={passagesError}
                  hasCitations={hasCitations}
                  onRetry={() =>
                    reloadPassages()
                  }
                />
              </>
            ) : (
              <div className="rounded-lg border border-slate-200 bg-white p-6 text-center text-sm text-slate-600">
                Select a slide from the list to edit it.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}