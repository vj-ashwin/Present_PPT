"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Spinner } from "@/components/ui/spinner";
import { apiFetch, ApiClientError } from "@/lib/api/client";
import { GenerationErrorAlert, messageError, toWorkspaceError, type WorkspaceError } from "./generation-error";
import { QuotaGateNotice } from "./quota-gate-notice";
import { FREE_LIMIT_ZERO_CODE } from "@/config/limit-copy";
import {
  quotaActionButtonLabel,
  quotaActionGate,
  type QuotaSnapshot,
} from "@/lib/limits/quota-display";
import type { Slide, Citation, DeckWithMeta } from "@/lib/validation/slide-schema";
import { SlideDeckSchema } from "@/lib/validation/slide-schema";
import type { SlideGenerationProgress } from "@/lib/projects/progress";
import type { ProjectSummary } from "@/lib/projects/types";
import type { SlideTheme } from "@/lib/validation/theme-schema";
import {
  CUSTOM_SLIDE_THEME_ID,
  DEFAULT_SLIDE_THEME_ID,
  availableSlideThemes,
  resolveSlideTheme,
} from "@/lib/design/slide-themes";
import { extractPptxTheme } from "@/lib/design/pptx-theme";
import { SOURCE_MAX_FILE_BYTES } from "@/lib/sources/upload-limits";
import { SlidePreview } from "./slide-preview";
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
import { SlideList } from "./slide-list";
import { SlideGenerationProgressView } from "./slide-generation-progress";

/** PPT Draft reviews and regenerates; PPT Editor edits on canvas and exports. */
export type SlidesTabMode = "draft" | "editor";

interface SlidesTabProps {
  mode: SlidesTabMode;
  onOpenEditor?: () => void;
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

interface PassageState {
  key: string;
  passages: SlidePassage[];
  error: string | null;
}

interface SlidePassage {
  id: string;
  sourceId: string;
  sourceName: string;
  sourceType: string | null;
  location: Citation["location"];
  headingPath: string[];
  text: string;
}

const AUTOSAVE_DELAY_MS = 900;
const MAX_INSTRUCTION_LENGTH = 600;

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
  mode,
  onOpenEditor,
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

  const [themeSaving, setThemeSaving] = useState(false);
  const [themeImporting, setThemeImporting] = useState(false);
  const [themeError, setThemeError] = useState<string | null>(null);
  const [themeNotice, setThemeNotice] = useState<string | null>(null);
  const themeFileRef = useRef<HTMLInputElement>(null);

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

  const [passageState, setPassageState] = useState<PassageState>({
    key: "",
    passages: [],
    error: null,
  });
  const [passagesReloadKey, setPassagesReloadKey] = useState(0);

  const latestDeckRef = useRef<DeckWithMeta | null>(deck);
  const historyRef = useRef<DeckHistory>(emptyHistory());
  const [historySize, setHistorySize] = useState({ undo: 0, redo: 0 });
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const editorMode = mode === "editor";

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
    if (!active || !editorMode) return;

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
  }, [active, editorMode, applyHistoryStep]);

  const { exporting, progress: exportProgress, run: runExport } = useDeckExport({
    projectId,
    deck,
    onNotice: setExportNotice,
    onUnauthorized: () => router.replace("/signin"),
  });

  const passageSlideId = selectedSlide?.id ?? null;
  const passagesKey = selectedSlide
    ? JSON.stringify(selectedSlide.citations)
    : "";
  const hasCitations = (selectedSlide?.citations.length ?? 0) > 0;
  const passagesRequestKey =
    passageSlideId && hasCitations
      ? `${passageSlideId}|${passagesKey}|${passagesReloadKey}`
      : "";

  useEffect(() => {
    if (!passagesRequestKey || !passageSlideId) return;

    let cancelled = false;

    apiFetch(
      `/api/projects/${projectId}/slides?slideId=${encodeURIComponent(passageSlideId)}`,
    )
      .then(async (response) => (await response.json()) as { passages?: unknown })
      .then((data) => {
        if (cancelled) return;
        setPassageState({
          key: passagesRequestKey,
          passages: Array.isArray(data.passages)
            ? (data.passages as SlidePassage[])
            : [],
          error: null,
        });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (error instanceof ApiClientError && error.status === 401) {
          router.replace("/signin");
          return;
        }
        setPassageState({
          key: passagesRequestKey,
          passages: [],
          error:
            error instanceof Error
              ? error.message
              : "Failed to load source passages.",
        });
      });

    return () => {
      cancelled = true;
    };
  }, [projectId, passageSlideId, passagesRequestKey, router]);

  const passagesLoading =
    Boolean(passagesRequestKey) && passageState.key !== passagesRequestKey;
  const passages =
    passageState.key === passagesRequestKey ? passageState.passages : [];
  const passagesError =
    passageState.key === passagesRequestKey ? passageState.error : null;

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
  const themeOptions = availableSlideThemes(customTheme);

  const persistTheme = async (
    nextThemeId: string,
    nextCustomTheme?: SlideTheme,
    successMessage?: string,
  ): Promise<boolean> => {
    setThemeSaving(true);
    setThemeError(null);
    setThemeNotice(null);

    try {
      const response = await apiFetch(`/api/projects/${projectId}`, {
        method: "PATCH",
        body: JSON.stringify({
          action: "set-theme",
          themeId: nextThemeId,
          ...(nextCustomTheme ? { customTheme: nextCustomTheme } : {}),
        }),
      });

      const body = (await response.json()) as { project?: ProjectSummary };
      if (!body.project) {
        throw new Error("The server did not return the updated project.");
      }

      const savedThemeId = body.project.slideThemeId ?? DEFAULT_SLIDE_THEME_ID;
      onThemeChange(savedThemeId, body.project.customSlideTheme);

      const savedTheme = resolveSlideTheme(
        savedThemeId,
        body.project.customSlideTheme,
      );
      setThemeNotice(
        successMessage ?? `Theme changed to ${savedTheme.name}.`,
      );
      return true;
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) {
        router.replace("/signin");
        return false;
      }

      setThemeError(
        error instanceof Error
          ? error.message
          : "The slide theme could not be saved.",
      );
      return false;
    } finally {
      setThemeSaving(false);
    }
  };

  const handleThemeFileSelected = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    if (!/\.pptx$/i.test(file.name)) {
      setThemeError("Choose a .pptx file to import a theme.");
      return;
    }
    if (file.size > SOURCE_MAX_FILE_BYTES) {
      setThemeError("Theme files must be 100 MB or smaller.");
      return;
    }

    setThemeImporting(true);
    setThemeError(null);
    setThemeNotice(null);

    try {
      const parsedTheme = await extractPptxTheme(file);
      await persistTheme(
        CUSTOM_SLIDE_THEME_ID,
        parsedTheme,
        `Imported "${parsedTheme.name}" and applied it to the deck.`,
      );
    } catch (error) {
      setThemeError(
        error instanceof Error
          ? error.message
          : "The .pptx theme could not be imported.",
      );
    } finally {
      setThemeImporting(false);
    }
  };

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
        <h3 className="mt-4 text-lg font-medium text-slate-900">
          Slides tab locked
        </h3>
        <p className="mt-2 max-w-md text-sm text-slate-600">
          Approve the outline in the <strong>Outline</strong> tab and generate slides
          to unlock the deck editor.
        </p>
      </div>
    );
  }

  if (!deck) {
    if (slideGeneration) {
      return (
        <div className="flex h-full flex-1 flex-col items-center justify-center p-8">
          <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-6">
            <h3 className="text-lg font-medium text-slate-900">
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
        <h3 className="text-lg font-medium text-slate-900">No slide deck yet</h3>
        <p className="mt-2 max-w-md text-sm text-slate-600">
          Generate slides from an approved outline to start editing.
        </p>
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-slate-600">
              {selectedSlide ? (
                <>
                  Slide {selectedSlide.order + 1} of {deck.slides.length}
                </>
              ) : (
                "Select a slide"
              )}
            </p>

            <div className="flex items-center gap-3">
              {saving ? (
                <span className="flex items-center gap-1.5 text-xs text-slate-500">
                  <Spinner className="h-3.5 w-3.5" />
                  Saving…
                </span>
              ) : saveError ? (
                <span className="text-xs font-medium text-red-700">
                  Autosave failed
                </span>
              ) : isDirty ? (
                <span className="text-xs text-slate-500">Unsaved changes</span>
              ) : (
                <span className="text-xs text-emerald-700">Saved</span>
              )}

              {editorMode ? (
                <>
                  <button
                    type="button"
                    onClick={() => applyHistoryStep("undo")}
                    disabled={historySize.undo === 0}
                    aria-label="Undo"
                    title="Undo (Ctrl+Z)"
                    className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:text-slate-400"
                  >
                    Undo
                  </button>
                  <button
                    type="button"
                    onClick={() => applyHistoryStep("redo")}
                    disabled={historySize.redo === 0}
                    aria-label="Redo"
                    title="Redo (Ctrl+Y)"
                    className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:text-slate-400"
                  >
                    Redo
                  </button>
                </>
              ) : null}
              <button
                type="button"
                onClick={() => void saveCurrentDeck()}
                disabled={!isDirty || saving}
                className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:text-slate-400"
              >
                Save now
              </button>
              {editorMode ? (
                <button
                  type="button"
                  onClick={() => {
                    void saveCurrentDeck().then((saved) => {
                      if (saved) void runExport();
                    });
                  }}
                  disabled={exporting || deck.slides.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-400"
                >
                  {exporting ? <Spinner className="h-3.5 w-3.5" /> : null}
                  Export PPTX
                </button>
              ) : null}
            </div>
          </div>

          {/* Theme controls get their own row: the editor column is narrow
              whenever both side panes are open. */}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <label
              htmlFor="slide-theme-select"
              className="whitespace-nowrap text-xs text-slate-500"
            >
              Theme
            </label>
            <select
              id="slide-theme-select"
              value={themeId}
              onChange={(event) => {
                const next = event.target.value;
                if (next === CUSTOM_SLIDE_THEME_ID && !customTheme) {
                  setThemeError(
                    "Import a .pptx theme before selecting the custom theme.",
                  );
                  return;
                }
                void persistTheme(next);
              }}
              disabled={themeSaving}
              className="max-w-[9rem] rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:opacity-50"
            >
              {themeOptions.map((theme) => (
                <option key={theme.id} value={theme.id}>
                  {theme.name}
                </option>
              ))}
            </select>
            {themeSaving && <Spinner className="h-3.5 w-3.5" />}
            <label
              title="Import a .pptx theme file"
              className={`inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-1 text-xs font-medium transition-colors ${
                themeImporting
                  ? "border-blue-300 bg-blue-50 text-blue-700"
                  : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {themeImporting ? (
                <>
                  <Spinner className="h-3.5 w-3.5" />
                  Importing…
                </>
              ) : (
                "Import Theme"
              )}
              <input
                ref={themeFileRef}
                type="file"
                accept=".pptx"
                className="sr-only"
                onChange={(event) => void handleThemeFileSelected(event)}
                disabled={themeImporting}
                aria-label="Import .pptx theme file"
              />
            </label>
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
              <div
                role="alert"
                className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
              >
                <p>{saveError}</p>
                <button
                  type="button"
                  onClick={() => void saveCurrentDeck()}
                  className="mt-2 font-medium underline underline-offset-4"
                >
                  Retry save
                </button>
              </div>
            )}

            {themeError && (
              <div
                role="alert"
                className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
              >
                {themeError}
                <button
                  type="button"
                  onClick={() => setThemeError(null)}
                  className="mt-2 font-medium underline underline-offset-4"
                >
                  Dismiss
                </button>
              </div>
            )}

            {themeNotice && (
              <div
                role="status"
                className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
              >
                {themeNotice}
                <button
                  type="button"
                  onClick={() => setThemeNotice(null)}
                  className="ml-3 font-medium underline underline-offset-4"
                >
                  Dismiss
                </button>
              </div>
            )}

            {selectedSlide ? (
              <>
                {exportProgress || exportNotice ? (
                  <div className="space-y-2">
                    <ExportProgressBar progress={exportProgress} />
                    {exportNotice ? (
                      <p
                        role="status"
                        className={`rounded-md border px-3 py-2 text-sm ${
                          exportNotice.startsWith("Exported")
                            ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                            : "border-red-200 bg-red-50 text-red-800"
                        }`}
                      >
                        {exportNotice}
                        <button
                          type="button"
                          onClick={() => setExportNotice(null)}
                          className="ml-3 font-medium underline underline-offset-4"
                        >
                          Dismiss
                        </button>
                      </p>
                    ) : null}
                  </div>
                ) : null}

                {editorMode ? (
                  <p className="text-xs text-slate-500">
                    Click text to edit it. Changes save automatically.
                  </p>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
                    <p className="text-xs text-slate-600">
                      Review the generated draft here. Use the PPT Editor to
                      change text, layout, images and diagrams, then export.
                    </p>
                    {onOpenEditor ? (
                      <button
                        type="button"
                        onClick={onOpenEditor}
                        className="rounded-md bg-blue-700 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-800"
                      >
                        Open PPT Editor
                      </button>
                    ) : null}
                  </div>
                )}

                {editorMode ? (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleAddTextBox}
                        className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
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
                ) : (
                  <SlidePreview
                    slide={selectedSlide}
                    theme={activeTheme}
                    pendingImage={slideImage.pending}
                  />
                )}

                {editorMode ? (
                  <SlideEditorForm
                    key={`${deck.deckId}:${selectedSlide.id}`}
                    projectId={projectId}
                    projectSubject={projectSubject}
                    slide={selectedSlide}
                    onChange={handleSlideChange}
                    imageController={slideImage}
                  />
                ) : null}

                {!editorMode ? (
                <section className="rounded-lg border border-slate-200 bg-white p-4">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Regenerate this slide
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Describe the change. The slide keeps its position and
                    visuals; citations are checked against the stored sources.
                  </p>
                  {regenGate.blocked ? (
                    <QuotaGateNotice gate={regenGate} className="mt-2" />
                  ) : null}
                  <textarea
                    value={instruction}
                    onChange={(event) => setInstruction(event.target.value)}
                    maxLength={MAX_INSTRUCTION_LENGTH}
                    rows={3}
                    aria-label="Regeneration instruction"
                    placeholder="e.g., Explain the mechanism in simpler terms and add one exam example."
                    className="mt-2 w-full rounded-md border border-slate-300 px-3 py-2 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
                  />
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-slate-400">
                      {instruction.length}/{MAX_INSTRUCTION_LENGTH}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleRegenerate()}
                      disabled={!instruction.trim() || regenerating || regenGate.blocked}
                      className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-400"
                    >
                      {regenerating ? (
                        <>
                          <Spinner className="h-3.5 w-3.5" />
                          Regenerating…
                        </>
                      ) : (
                        quotaActionButtonLabel(
                          quota,
                          "regen",
                          "Regenerate with instruction",
                        )
                      )}
                    </button>
                  </div>

                  {regenError && (
                    <GenerationErrorAlert
                      error={regenError}
                      onRetry={
                        regenError.code === FREE_LIMIT_ZERO_CODE
                          ? undefined
                          : () => void handleRegenerate()
                      }
                      retryDisabled={regenerating || !instruction.trim()}
                      compact
                      className="mt-2"
                    />
                  )}
                  {regenNotice && (
                    <p
                      role="status"
                      className="mt-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800"
                    >
                      {regenNotice}
                    </p>
                  )}
                </section>
                ) : null}

                <SlidePassages
                  passages={passages}
                  loading={passagesLoading}
                  error={passagesError}
                  hasCitations={hasCitations}
                  onRetry={() =>
                    setPassagesReloadKey((current) => current + 1)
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