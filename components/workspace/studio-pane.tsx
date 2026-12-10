"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Spinner } from "@/components/ui/spinner";
import { apiFetch, ApiClientError } from "@/lib/api/client";
import type { Outline } from "@/lib/validation/outline-schema";
import type { DeckWithMeta } from "@/lib/validation/slide-schema";
import type { SlideGenerationProgress } from "@/lib/projects/progress";
import { SlideGenerationProgressView } from "./slide-generation-progress";
import { rasterizeAllDeckDiagrams } from "@/lib/visuals/mermaid-rasterize";
import { PaneCollapseButton } from "./layout";

export type ActiveGeneration =
  | "generate-outline"
  | "regenerate-outline"
  | "generate-slides";

interface OutlineWithMeta extends Outline {
  id: string;
  approved: boolean;
  createdAt: string;
  generationProvider?: string | null;
  generationModel?: string | null;
}

interface StudioPaneProps {
  projectId: string;
  outline: OutlineWithMeta | null;
  deck: DeckWithMeta | null;
  deckHistory: Array<{ versionId: string; title: string; slideCount: number; createdAt: string; generationProvider?: string | null; generationModel?: string | null }>;
  onGenerateOutline: () => void;
  onRegenerateOutline: () => void;
  onLoadOutlineVersion: (outlineId: string) => void;
  onGenerateSlides: () => void;
  onLoadDeckVersion: (versionId: string) => void;
  activeGeneration: ActiveGeneration | null;
  slideProgress: SlideGenerationProgress | null;
  now: number;
  loadingVersion: string | null;
  loadingDeckVersion: string | null;
  error?: string | null;
  onDismissError?: () => void;
  onCollapse?: () => void;
  history: Array<{
    id: string;
    title: string;
    slideCount: number;
    approved: boolean;
    createdAt: string;
    generationProvider?: string | null;
    generationModel?: string | null;
  }>;
}

export function StudioPane({
  projectId,
  outline,
  deck,
  deckHistory,
  onGenerateOutline,
  onRegenerateOutline,
  onLoadOutlineVersion,
  onGenerateSlides,
  onLoadDeckVersion,
  activeGeneration,
  slideProgress,
  now,
  loadingVersion,
  loadingDeckVersion,
  error,
  onDismissError,
  onCollapse,
  history,
}: StudioPaneProps) {
  const router = useRouter();
  const [notice, setNotice] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const busy = activeGeneration !== null;
  const generatingOutline = activeGeneration === "generate-outline";
  const regeneratingOutline = activeGeneration === "regenerate-outline";
  const generatingSlides = activeGeneration === "generate-slides";

  const handleExportPPTX = async () => {
    if (!deck || exporting) return;

    setExporting(true);
    setNotice("Preparing export…");

    try {
      // Rasterize ALL Mermaid diagrams in the deck (not just visible ones)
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

      setNotice(`Exported "${deck.title}" as .pptx successfully.`);
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) {
        router.push("/signin");
        return;
      }
      setNotice(
        error instanceof Error
          ? `Export failed: ${error.message}`
          : "Export failed. Please try again.",
      );
    } finally {
      setExporting(false);
    }
  };

  const dismissAlert = () => {
    setNotice(null);
    onDismissError?.();
  };

  const alertMessage = error ?? notice;

  return (
    <div className="flex flex-col h-full bg-white">
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-200">
        <h3 className="font-semibold text-slate-900 text-lg flex items-center gap-2">
          <svg className="w-5 h-5 text-slate-500" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4" />
          </svg>
          Studio &amp; History
        </h3>
        {onCollapse && (
          <PaneCollapseButton
            side="right"
            label="Studio & History"
            onCollapse={onCollapse}
          />
        )}
      </div>

      {alertMessage && (
        <div
          role="alert"
          className="m-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          {alertMessage}
          <button
            type="button"
            onClick={dismissAlert}
            className="mt-2 font-medium underline underline-offset-4 text-sm"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* Generation Actions */}
        <section className="space-y-3">
          <h4 className="text-sm font-semibold text-slate-900 uppercase tracking-[0.1em] text-slate-500">
            Generation
          </h4>

          <button
            onClick={onGenerateOutline}
            disabled={busy || !!outline}
            className={`w-full rounded-md px-4 py-3 text-sm font-medium transition-colors text-left ${
              generatingOutline
                ? "bg-blue-700 text-white cursor-wait"
                : busy || !!outline
                  ? "bg-slate-100 text-slate-500 cursor-not-allowed"
                  : "bg-blue-700 text-white hover:bg-blue-800"
            }`}
          >
            <div className="flex items-center justify-between">
              <span>
                {generatingOutline ? (
                  <>
                    <Spinner className="inline h-4 w-4 mr-2" />
                    Generating outline…
                  </>
                ) : outline ? (
                  "Outline generated"
                ) : (
                  "Generate Outline"
                )}
              </span>
              <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
              </svg>
            </div>
            <p className="mt-1 text-xs opacity-70">
              {generatingOutline
                ? "Creating outline from sources and intake…"
                : outline
                  ? "An outline already exists. Use Regenerate to create a new version."
                  : "Creates a new outline from your sources and structured intake."}
            </p>
          </button>

          {outline && (
            <button
              onClick={onRegenerateOutline}
              disabled={busy}
              className={`w-full rounded-md px-4 py-3 text-sm font-medium transition-colors text-left ${
                regeneratingOutline
                  ? "border border-blue-300 bg-blue-50 text-blue-800 cursor-wait"
                  : busy
                    ? "bg-slate-100 text-slate-500 cursor-not-allowed"
                    : "border border-slate-300 text-slate-700 hover:bg-slate-50"
              }`}
            >
              <div className="flex items-center justify-between">
                <span>
                  {regeneratingOutline ? (
                    <>
                      <Spinner className="inline h-4 w-4 mr-2" />
                      Regenerating…
                    </>
                  ) : (
                    "Regenerate Outline"
                  )}
                </span>
                <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
              </div>
              <p className="mt-1 text-xs opacity-70">
                Creates a fresh outline version from the same sources and intake.
              </p>
            </button>
          )}

          <button
            onClick={onGenerateSlides}
            disabled={!outline?.approved || busy}
            className={`w-full rounded-md px-4 py-3 text-sm font-medium transition-colors text-left ${
              generatingSlides
                ? "bg-emerald-700 text-white cursor-wait"
                : !outline?.approved || busy
                  ? "bg-slate-100 text-slate-500 cursor-not-allowed"
                  : "bg-emerald-700 text-white hover:bg-emerald-800"
            }`}
          >
            <div className="flex items-center justify-between">
              <span>
                {generatingSlides ? (
                  <>
                    <Spinner className="inline h-4 w-4 mr-2" />
                    Generating slides…
                  </>
                ) : deck ? (
                  "Slide deck generated"
                ) : (
                  "Generate Slides"
                )}
              </span>
              <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <rect x="3" y="4" width="18" height="12" rx="1.5" strokeWidth={2} />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 16v4M8 20h8" />
              </svg>
            </div>
            <p className="mt-1 text-xs opacity-70">
              {generatingSlides
                ? "Writing the deck in batches from your approved outline…"
                : deck
                  ? "A slide deck already exists. Use the Slides tab to edit or regenerate."
                  : outline?.approved
                    ? "Creates a full slide deck from your approved outline and sources."
                    : "Approve the outline first to unlock slide generation."}
            </p>
            {generatingSlides && slideProgress ? (
              <SlideGenerationProgressView
                progress={slideProgress}
                now={now}
                variant="onDark"
              />
            ) : null}
          </button>

          <button
            onClick={handleExportPPTX}
            disabled={!deck || deck.slides.length === 0 || exporting}
            className={`w-full rounded-md px-4 py-3 text-sm font-medium transition-colors text-left ${
              exporting
                ? "bg-emerald-700 text-white cursor-wait"
                : !deck || deck.slides.length === 0
                  ? "bg-slate-100 text-slate-500 cursor-not-allowed"
                  : "bg-emerald-700 text-white hover:bg-emerald-800"
            }`}
          >
            <div className="flex items-center justify-between">
              <span>
                {exporting ? (
                  <>
                    <Spinner className="inline h-4 w-4 mr-2" />
                    Exporting .pptx…
                  </>
                ) : (
                  "Export PPTX"
                )}
              </span>
              <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
            </div>
            <p className="mt-1 text-xs opacity-70">
              {exporting
                ? "Generating PowerPoint file…"
                : !deck || deck.slides.length === 0
                  ? "Generate a slide deck first to enable export."
                  : "Downloads the current deck as a .pptx file with theme, diagrams, and images."}
            </p>
          </button>
        </section>

        {/* Outline History */}
        <section className="pt-4 border-t border-slate-200 space-y-3">
          <h4 className="text-sm font-semibold text-slate-900 uppercase tracking-[0.1em] text-slate-500">
            Outline History ({history.length})
          </h4>

          {history.length === 0 ? (
            <p className="text-sm text-slate-500 text-center py-8">
              No outline versions yet. Generate your first outline.
            </p>
          ) : (
            <ul className="divide-y divide-slate-200 rounded-lg border border-slate-300">
              {history.map((version) => (
                <li
                  key={version.id}
                  className={`px-4 py-3 flex items-center justify-between gap-3 ${
                    version.id === outline?.id ? "bg-blue-50" : ""
                  }`}
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-slate-900 truncate">
                        {version.title}
                      </span>
                      {version.approved && (
                        <span className="shrink-0 rounded bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800">
                          Approved
                        </span>
                      )}
                      <span className="shrink-0 rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                        {version.slideCount} slides
                      </span>
                    </div>
                    <div className="mt-1 flex items-center gap-3 text-xs text-slate-500">
                      <span>
                        {new Date(version.createdAt).toLocaleString()}
                      </span>
                      {version.generationProvider && (
                        <>
                          <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                            {version.generationProvider}
                          </span>
                          {version.generationModel && (
                            <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                              {version.generationModel}
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  <button
                    onClick={() => onLoadOutlineVersion(version.id)}
                    disabled={loadingVersion === version.id || version.id === outline?.id}
                    className={`shrink-0 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                      loadingVersion === version.id
                        ? "bg-slate-100 text-slate-500 cursor-not-allowed"
                        : version.id === outline?.id
                        ? "bg-blue-100 text-blue-700 cursor-default"
                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    }`}
                  >
                    {loadingVersion === version.id ? (
                      <Spinner className="h-3.5 w-3.5" />
                    ) : version.id === outline?.id ? (
                      "Active"
                    ) : (
                      "Load"
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Deck History */}
        <section className="pt-4 border-t border-slate-200 space-y-3">
          <h4 className="text-sm font-semibold text-slate-900 uppercase tracking-[0.1em] text-slate-500">
            Deck History ({deckHistory.length})
          </h4>

          {deckHistory.length === 0 ? (
            <p className="text-sm text-slate-500 text-center py-8">
              No slide decks yet. Generate slides from an approved outline.
            </p>
          ) : (
            <ul className="divide-y divide-slate-200 rounded-lg border border-slate-300">
              {deckHistory.map((version) => (
                <li
                  key={version.versionId}
                  className={`px-4 py-3 flex items-center justify-between gap-3 ${
                    version.versionId === deck?.versionId ? "bg-emerald-50" : ""
                  }`}
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-slate-900 truncate">
                        {version.title}
                      </span>
                      <span className="shrink-0 rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                        {version.slideCount} slides
                      </span>
                    </div>
                    <div className="mt-1 flex items-center gap-3 text-xs text-slate-500">
                      <span>
                        {new Date(version.createdAt).toLocaleString()}
                      </span>
                      {version.generationProvider && (
                        <>
                          <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                            {version.generationProvider}
                          </span>
                          {version.generationModel && (
                            <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                              {version.generationModel}
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  <button
                    onClick={() => onLoadDeckVersion(version.versionId)}
                    disabled={loadingDeckVersion === version.versionId || version.versionId === deck?.versionId}
                    className={`shrink-0 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                      loadingDeckVersion === version.versionId
                        ? "bg-slate-100 text-slate-500 cursor-not-allowed"
                        : version.versionId === deck?.versionId
                        ? "bg-emerald-100 text-emerald-700 cursor-default"
                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    }`}
                  >
                    {loadingDeckVersion === version.versionId ? (
                      <Spinner className="h-3.5 w-3.5" />
                    ) : version.versionId === deck?.versionId ? (
                      "Active"
                    ) : (
                      "Load"
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}