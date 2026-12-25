"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  quotaActionGate,
  type QuotaSnapshot,
} from "@/lib/limits/quota-display";
import type { DeckWithMeta, Slide, SlideBox } from "@/lib/validation/slide-schema";
import type { SlideGenerationProgress } from "@/lib/projects/progress";
import type { SlideTheme } from "@/lib/validation/theme-schema";
import {
  DEFAULT_SLIDE_THEME_ID,
  resolveSlideTheme,
} from "@/lib/design/slide-themes";
import { ThemeControls } from "./theme-controls";
import { SlideCanvas } from "./slide-canvas";
import { SlideEditorForm } from "./slide-editor-form";
import { useSlideImage } from "./use-slide-image";
import { useDeckEditor } from "./use-deck-editor";
import { useDeckExport } from "./use-deck-export";
import { useEditorHelp } from "./use-editor-help";
import { useSlideBoxes } from "./use-slide-boxes";
import { useSlideRegeneration } from "./use-slide-regeneration";
import { DeckSaveAlerts, DeckSaveStatus } from "./deck-save-status";
import { ExportProgressBar } from "./export-progress-bar";
import { SlidePassages } from "./slide-passages";
import { useSlidePassages } from "./use-slide-passages";
import { SlideList } from "./slide-list";
import { SlideRegeneratePanel } from "./slide-regenerate-panel";
import { SlideGenerationProgressView } from "./slide-generation-progress";
import { SlidesTabEmpty } from "./slides-tab-empty";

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
  /** Loads the stored deck again after another tab changed it. */
  onReloadDeck: () => Promise<void>;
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
  onReloadDeck,
}: SlidesTabProps) {
  const router = useRouter();
  const regenGate = quotaActionGate(quota, "regen");

  const [selectedSlideId, setSelectedSlideId] = useState<string | null>(null);

  // Theme selection is controlled by the parent via props so the dropdown,
  // preview, and server always agree. Local state would need a sync effect
  // which triggers cascading re-renders.
  const themeId = projectThemeId ?? DEFAULT_SLIDE_THEME_ID;
  const customTheme = projectCustomTheme;
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const selectedSlide = deck?.slides.find((slide) => slide.id === selectedSlideId) ?? deck?.slides[0] ?? null;

  const [showHelp, dismissHelp] = useEditorHelp();
  const editor = useDeckEditor({
    projectId,
    deck,
    active,
    onDeckChange,
    onReloadDeck,
    onEdit: dismissHelp,
  });
  const { updateSlide, saveCurrentDeck, runDeckChange } = editor;

  const slideImage = useSlideImage(
    projectId,
    selectedSlide?.id ?? null,
    updateSlide,
    () => router.replace("/signin"),
    runDeckChange,
  );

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

  const regeneration = useSlideRegeneration({
    projectId,
    selectedSlide,
    regenGate,
    editor,
    onQuotaRefresh,
  });

  const handleSelectSlide = (slideId: string) => {
    setSelectedSlideId(slideId);
    setSelectedBoxId(null);
    regeneration.reset();
  };

  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [pickerSlideId, setPickerSlideId] = useState<string | null>(null);

  const {
    selectedBoxId,
    setSelectedBoxId,
    moveNotice,
    handleDeleteBox,
    handleAddTextBox,
    handleDropOnSlide,
  } = useSlideBoxes({
    projectId,
    deck,
    selectedSlide,
    updateSlide,
    runDeckChange,
    removeImage: slideImage.remove,
  });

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

  const activeTheme = resolveSlideTheme(themeId, customTheme);

  if (locked || !deck) {
    return (
      <SlidesTabEmpty
        locked={locked}
        slideGeneration={slideGeneration}
        progressNow={progressNow}
        onGoToOutline={onGoToOutline}
        onGenerateSlides={onGenerateSlides}
      />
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
          <ThemeControls
            projectId={projectId}
            themeId={themeId}
            customTheme={customTheme}
            onThemeChange={onThemeChange}
            leading={
              <p className="shrink-0 pr-1 text-sm text-slate-600 max-xl:hidden">
                {selectedSlide
                  ? `Slide ${selectedSlide.order + 1} of ${deck.slides.length}`
                  : "Select a slide"}
              </p>
            }
          >
            <Button
              size="sm"
              variant="secondary"
              onClick={handleAddTextBox}
              disabled={!selectedSlide}
            >
              + Text box
            </Button>
            <div className="ml-auto flex shrink-0 items-center gap-2 max-xl:order-first max-xl:ml-0">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => editor.applyHistoryStep("undo")}
                disabled={editor.historySize.undo === 0}
                aria-label="Undo"
                title="Undo (Ctrl+Z)"
              >
                Undo
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => editor.applyHistoryStep("redo")}
                disabled={editor.historySize.redo === 0}
                aria-label="Redo"
                title="Redo (Ctrl+Y)"
              >
                Redo
              </Button>
              <DeckSaveStatus editor={editor} />
            </div>
          </ThemeControls>
        </div>

        <DeckSaveAlerts editor={editor} />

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

                {showHelp ? (
                  <p className="text-xs text-slate-500">
                    Click text to edit it. Drag a box to move it, drag its
                    handles to resize it, or drop it on another slide in the
                    list. Changes save automatically.
                  </p>
                ) : null}

                <>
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
                      onReplaceImage={() => setPickerSlideId(selectedSlide.id)}
                      deckTitle={deck.title}
                    />
                  </>

                  <SlideEditorForm
                    key={`${deck.deckId}:${selectedSlide.id}`}
                    projectId={projectId}
                    projectSubject={projectSubject}
                    slide={selectedSlide}
                    onChange={handleSlideChange}
                    imageController={slideImage}
                    showImagePicker={pickerSlideId === selectedSlide.id}
                    onShowImagePicker={(show) =>
                      setPickerSlideId(show ? selectedSlide.id : null)
                    }
                  />

                <SlideRegeneratePanel
                  instruction={regeneration.instruction}
                  onInstructionChange={regeneration.setInstruction}
                  regenerating={regeneration.regenerating}
                  regenError={regeneration.regenError}
                  regenNotice={regeneration.regenNotice}
                  regenGate={regenGate}
                  quota={quota}
                  onRegenerate={() => void regeneration.handleRegenerate()}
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
