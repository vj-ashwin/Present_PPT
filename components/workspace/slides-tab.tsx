"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Spinner } from "@/components/ui/spinner";
import { apiFetch, ApiClientError } from "@/lib/api/client";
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
import { SlideEditorForm } from "./slide-editor-form";
import { SlidePassages } from "./slide-passages";
import { SlideList } from "./slide-list";
import { SlideGenerationProgressView } from "./slide-generation-progress";
import { rasterizeAllDeckDiagrams } from "@/lib/visuals/mermaid-rasterize";

interface SlidesTabProps {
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
    speakerNotes: slide.speakerNotes ?? null,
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
}: SlidesTabProps) {
  const router = useRouter();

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
  const [regenError, setRegenError] = useState<string | null>(null);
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

  const updateSlide = useCallback(
    (slideId: string, patch: Partial<Slide>) => {
      const current = latestDeckRef.current;
      if (!current) return;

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
    [onDeckChange],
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
    setInstruction("");
    setRegenError(null);
    setRegenNotice(null);
  };

  const handleSlideChange = (patch: Partial<Slide>) => {
    if (!selectedSlide) return;
    updateSlide(selectedSlide.id, patch);
  };

  const handleRegenerate = async () => {
    if (!selectedSlide || !instruction.trim() || regenerating) return;

    const targetId = selectedSlide.id;
    setRegenerating(true);
    setRegenError(null);
    setRegenNotice(null);

    try {
      const saved = await saveCurrentDeck();
      if (!saved) {
        setRegenError("Your edits could not be saved. Fix the save error before regenerating.");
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
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) {
        router.replace("/signin");
        return;
      }
      setRegenError(
        error instanceof Error ? error.message : "Failed to regenerate slide.",
      );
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

  const [exporting, setExporting] = useState(false);

  const handleExportPPTX = async () => {
    if (!deck || deck.slides.length === 0 || exporting) return;

    setExporting(true);
    setThemeError(null);
    setThemeNotice("Preparing export…");

    try {
      // Rasterize ALL Mermaid diagrams in the deck
      const mermaidPngDataUrls = await rasterizeAllDeckDiagrams(deck);

      const response = await apiFetch(`/api/projects/${projectId}/export`, {
        method: "POST",
        body: JSON.stringify({ mermaidPngDataUrls }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new ApiClientError(
          errorData.error ?? `Export failed with status ${response.status}`,
          response.status,
        );
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = response.headers.get("Content-Disposition")?.split("filename=")[1]?.replace(/"/g, "") ?? "lecture-deck.pptx";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      setThemeNotice(`Exported "${deck.title}" as .pptx successfully.`);
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) {
        router.replace("/signin");
        return;
      }
      setThemeError(
        error instanceof Error
          ? `Export failed: ${error.message}`
          : "Export failed. Please try again.",
      );
    } finally {
      setExporting(false);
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
    <div className="flex h-full min-h-0 flex-1 overflow-hidden">
      <SlideList
        slides={deck.slides}
        selectedId={selectedSlide?.id ?? null}
        onSelect={handleSelectSlide}
      />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2">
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
            {/* Theme selector */}
            <div className="flex items-center gap-2">
              <label
                htmlFor="slide-theme-select"
                className="text-xs text-slate-500"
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
                className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:opacity-50"
              >
                {themeOptions.map((theme) => (
                  <option key={theme.id} value={theme.id}>
                    {theme.name}
                  </option>
                ))}
              </select>
              {themeSaving && <Spinner className="h-3.5 w-3.5" />}
              <label
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium transition-colors ${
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
                  "Import .pptx Theme"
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

            <button
              type="button"
              onClick={() => void saveCurrentDeck()}
              disabled={!isDirty || saving}
              className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:text-slate-400"
            >
              Save now
            </button>

            {deck && !locked && (
              <button
                type="button"
                onClick={handleExportPPTX}
                disabled={exporting}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:bg-slate-400"
              >
                {exporting ? (
                  <>
                    <Spinner className="h-3.5 w-3.5" />
                    Exporting…
                  </>
                ) : (
                  <>
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                    </svg>
                    Export .pptx
                  </>
                )}
              </button>
            )}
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
                <SlidePreview slide={selectedSlide} theme={activeTheme} />

                <SlideEditorForm
                  key={`${deck.deckId}:${selectedSlide.id}`}
                  projectId={projectId}
                  projectSubject={projectSubject}
                  slide={selectedSlide}
                  onChange={handleSlideChange}
                />

                <section className="rounded-lg border border-slate-200 bg-white p-4">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Regenerate this slide
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Describe the change. The slide keeps its position and
                    visuals; citations are checked against the stored sources.
                  </p>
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
                      disabled={!instruction.trim() || regenerating}
                      className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-400"
                    >
                      {regenerating ? (
                        <>
                          <Spinner className="h-3.5 w-3.5" />
                          Regenerating…
                        </>
                      ) : (
                        "Regenerate with instruction"
                      )}
                    </button>
                  </div>

                  {regenError && (
                    <p
                      role="alert"
                      className="mt-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
                    >
                      {regenError}
                    </p>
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