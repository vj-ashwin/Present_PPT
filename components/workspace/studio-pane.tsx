"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Spinner } from "@/components/ui/spinner";
import { apiFetch, ApiClientError } from "@/lib/api/client";
import type { Outline } from "@/lib/validation/outline-schema";
import type { DeckWithMeta } from "@/lib/validation/slide-schema";
import type { SlideGenerationProgress } from "@/lib/projects/progress";
import { formatRemainingSeconds } from "@/lib/projects/progress";
import { SlideGenerationProgressView } from "./slide-generation-progress";
import { rasterizeAllDeckDiagrams } from "@/lib/visuals/mermaid-rasterize";
import { PaneCollapseButton } from "./layout";
import { GenerationErrorAlert, type WorkspaceError } from "./generation-error";
import { QuotaGateNotice } from "./quota-gate-notice";
import {
  quotaActionButtonDescription,
  quotaActionButtonLabel,
  quotaActionGate,
  type QuotaSnapshot,
} from "@/lib/limits/quota-display";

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

interface ExportProgress {
  label: string;
  percent: number;
  remainingSeconds: number | null;
}

// Share of the bar given to each step: diagrams, server build, download.
const EXPORT_SERVER_START = 30;
const EXPORT_DOWNLOAD_START = 90;

/** Reads the file while reporting real download progress when the size is known. */
async function readExportBlob(
  response: Response,
  onProgress: (percent: number, remainingSeconds: number | null) => void,
): Promise<Blob> {
  const total = Number(response.headers.get("Content-Length") ?? 0);
  const reader = response.body?.getReader();
  if (!reader || !total) return response.blob();

  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let received = 0;
  const startedAt = Date.now();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value as Uint8Array<ArrayBuffer>);
    received += value.byteLength;
    const fraction = Math.min(1, received / total);
    const elapsed = (Date.now() - startedAt) / 1000;
    onProgress(
      Math.round(EXPORT_DOWNLOAD_START + (100 - EXPORT_DOWNLOAD_START) * fraction),
      fraction > 0 ? Math.ceil((elapsed / fraction) * (1 - fraction)) : null,
    );
  }
  return new Blob(chunks, {
    type: response.headers.get("Content-Type") ?? "application/octet-stream",
  });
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
  error?: WorkspaceError | null;
  onRetry?: () => void;
  onDismissError?: () => void;
  onCollapse?: () => void;
  quota?: QuotaSnapshot | null;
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
  onRetry,
  onDismissError,
  onCollapse,
  quota,
  history,
}: StudioPaneProps) {
  const router = useRouter();
  const [notice, setNotice] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(
    null,
  );

  // The server step has no progress events, so its share of the bar follows
  // an estimate based on how many images must be fetched; the other steps
  // report real counts.
  const runExportServerPhase = async (
    deckForExport: NonNullable<typeof deck>,
    mermaidPngDataUrls: Record<string, string>,
  ): Promise<Response> => {
    const imageSlides = deckForExport.slides.filter(
      (slide) => slide.storedImage || slide.image,
    ).length;
    const expectedMs = 3000 + imageSlides * 1500;
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      const elapsed = Date.now() - startedAt;
      const fraction = 1 - Math.exp(-elapsed / expectedMs);
      setExportProgress({
        label: "Building PowerPoint file",
        percent: Math.round(EXPORT_SERVER_START + (EXPORT_DOWNLOAD_START - EXPORT_SERVER_START) * fraction),
        remainingSeconds: Math.max(2, Math.ceil((expectedMs - elapsed) / 1000) + 2),
      });
    }, 250);
    try {
      return await apiFetch(`/api/projects/${projectId}/export`, {
        method: "POST",
        body: JSON.stringify({ mermaidPngDataUrls }),
      });
    } finally {
      window.clearInterval(timer);
    }
  };
  const busy = activeGeneration !== null;
  const generatingOutline = activeGeneration === "generate-outline";
  const regeneratingOutline = activeGeneration === "regenerate-outline";
  const generatingSlides = activeGeneration === "generate-slides";
  const outlineGate = quotaActionGate(quota, "outline");
  const slidesGate = quotaActionGate(quota, "ppt");
  const studioGate = outlineGate.blocked ? outlineGate : slidesGate;

  const handleExportPPTX = async () => {
    if (!deck || exporting) return;

    setExporting(true);
    setNotice(null);
    setExportProgress({ label: "Rendering diagrams", percent: 0, remainingSeconds: null });
    const startedAt = Date.now();

    try {
      // Rasterize ALL Mermaid diagrams in the deck (not just visible ones)
      const mermaidPngDataUrls = await rasterizeAllDeckDiagrams(deck, (done, total) => {
        const elapsed = (Date.now() - startedAt) / 1000;
        setExportProgress({
          label: `Rendering diagrams (${done}/${total})`,
          percent: Math.round((done / Math.max(total, 1)) * EXPORT_SERVER_START),
          remainingSeconds: done > 0 ? Math.ceil((elapsed / done) * (total - done)) + 5 : null,
        });
      });

      const response = await runExportServerPhase(deck, mermaidPngDataUrls);

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new ApiClientError(
          errorData.error ?? `Export failed with status ${response.status}`,
          response.status,
        );
      }

      const blob = await readExportBlob(response, (percent, remainingSeconds) =>
        setExportProgress({ label: "Downloading", percent, remainingSeconds }),
      );
      setExportProgress({ label: "Done", percent: 100, remainingSeconds: 0 });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = response.headers.get("Content-Disposition")?.split("filename=")[1]?.replace(/"/g, "") ?? "lecture-deck.pptx";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      const warningHeader = response.headers.get("X-Export-Warnings");
      let warnings: string[] = [];
      if (warningHeader) {
        try {
          const parsed: unknown = JSON.parse(decodeURIComponent(warningHeader));
          if (Array.isArray(parsed)) {
            warnings = parsed.filter((item): item is string => typeof item === "string");
          }
        } catch {
          warnings = ["Some images could not be loaded."];
        }
      }

      setNotice(
        warnings.length > 0
          ? `Exported "${deck.title}" as .pptx with warnings: ${warnings.join(" ")}`
          : `Exported "${deck.title}" as .pptx successfully.`,
      );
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
      setExportProgress(null);
    }
  };

  const dismissAlert = () => {
    setNotice(null);
    onDismissError?.();
  };

  const alertMessage = notice;
  const alertIsSuccess = Boolean(notice?.startsWith("Exported"));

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

      {error ? (
        <GenerationErrorAlert
          error={error}
          onRetry={onRetry}
          retryDisabled={busy}
          onDismiss={dismissAlert}
          className="m-4"
        />
      ) : alertMessage ? (
        <div
          role="status"
          className={`m-4 rounded-md border px-4 py-3 text-sm ${
            alertIsSuccess
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-blue-200 bg-blue-50 text-blue-800"
          }`}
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
      ) : null}

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* Generation Actions */}
        <section className="space-y-2">
          <h4 className="text-sm font-semibold text-slate-900 uppercase tracking-[0.1em] text-slate-500">
            Generation
          </h4>

          {outlineGate.blocked || slidesGate.blocked ? (
            <QuotaGateNotice gate={studioGate} />
          ) : null}

          {!outline ? (
            <button
              onClick={onGenerateOutline}
              disabled={busy || outlineGate.blocked}
              className={`w-full rounded-md px-3 py-2.5 text-sm font-medium transition-colors text-left ${
                generatingOutline
                  ? "bg-blue-700 text-white cursor-wait"
                  : busy || outlineGate.blocked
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
                  ) : (
                    quotaActionButtonLabel(quota, "outline", "Generate Outline")
                  )}
                </span>
                <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                </svg>
              </div>
              <p className="mt-1 text-xs opacity-70">
                {generatingOutline
                  ? "Creating outline from sources and intake…"
                  : quotaActionButtonDescription(
                      quota,
                      "outline",
                      "Creates a new outline from your sources and structured intake.",
                    )}
              </p>
            </button>
          ) : (
            <button
              onClick={onRegenerateOutline}
              disabled={busy || outlineGate.blocked}
              className={`w-full rounded-md px-3 py-2.5 text-sm font-medium transition-colors text-left ${
                regeneratingOutline
                  ? "border border-blue-300 bg-blue-50 text-blue-800 cursor-wait"
                  : busy || outlineGate.blocked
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
                    quotaActionButtonLabel(quota, "outline", "Regenerate Outline")
                  )}
                </span>
                <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
              </div>
              <p className="mt-1 text-xs opacity-70">
                {quotaActionButtonDescription(
                  quota,
                  "outline",
                  "Creates a fresh outline version from the same sources and intake.",
                )}
              </p>
            </button>
          )}

          <button
            onClick={onGenerateSlides}
            disabled={!outline?.approved || busy || slidesGate.blocked}
            className={`w-full rounded-md px-3 py-2.5 text-sm font-medium transition-colors text-left ${
              generatingSlides
                ? "bg-blue-700 text-white cursor-wait"
                : !outline?.approved || busy || slidesGate.blocked
                  ? "bg-slate-100 text-slate-500 cursor-not-allowed"
                  : deck
                    ? "border border-slate-300 text-slate-700 hover:bg-slate-50"
                    : "bg-blue-700 text-white hover:bg-blue-800"
            }`}
          >
            <div className="flex items-center justify-between">
              <span>
                {generatingSlides ? (
                  <>
                    <Spinner className="inline h-4 w-4 mr-2" />
                    Generating slides…
                  </>
                ) : (
                  quotaActionButtonLabel(
                    quota,
                    "ppt",
                    deck ? "Regenerate Slides" : "Generate Slides",
                  )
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
                : quotaActionButtonDescription(
                    quota,
                    "ppt",
                    deck
                      ? "Rebuilds the deck from the approved outline and keeps the old version in history."
                      : outline?.approved
                        ? "Creates a full slide deck from your approved outline and sources."
                        : "Approve the outline first to unlock slide generation.",
                  )}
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
            className={`w-full rounded-md px-3 py-2.5 text-sm font-medium transition-colors text-left ${
              exporting
                ? "border border-blue-300 bg-blue-50 text-blue-800 cursor-wait"
                : !deck || deck.slides.length === 0
                  ? "bg-slate-100 text-slate-500 cursor-not-allowed"
                  : "border border-slate-300 text-slate-700 hover:bg-slate-50"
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

          {exportProgress ? (
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={exportProgress.percent}
              aria-label="Export progress"
              className="space-y-1"
            >
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                <div
                  className="h-full rounded-full bg-blue-600 transition-[width] duration-200"
                  style={{ width: `${exportProgress.percent}%` }}
                />
              </div>
              <p className="flex justify-between text-xs text-slate-600">
                <span>
                  {exportProgress.label} · {exportProgress.percent}%
                </span>
                <span>
                  {exportProgress.remainingSeconds === null
                    ? "Estimating time…"
                    : exportProgress.remainingSeconds <= 0
                      ? "Finishing"
                      : formatRemainingSeconds(exportProgress.remainingSeconds)}
                </span>
              </p>
            </div>
          ) : null}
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
                  className={`flex items-start justify-between gap-3 px-3 py-2.5 ${
                    version.id === outline?.id ? "bg-blue-50" : ""
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <p
                      className="line-clamp-2 text-sm font-medium text-slate-900"
                      title={version.title}
                    >
                      {version.title}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500">
                      {version.approved && (
                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-medium text-emerald-800">
                          Approved
                        </span>
                      )}
                      <span>{version.slideCount} slides</span>
                      <span aria-hidden="true">·</span>
                      <span>{new Date(version.createdAt).toLocaleString()}</span>
                    </div>
                  </div>

                  <button
                    onClick={() => onLoadOutlineVersion(version.id)}
                    disabled={loadingVersion === version.id || version.id === outline?.id}
                    className={`shrink-0 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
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
                  className={`flex items-start justify-between gap-3 px-3 py-2.5 ${
                    version.versionId === deck?.versionId ? "bg-emerald-50" : ""
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <p
                      className="line-clamp-2 text-sm font-medium text-slate-900"
                      title={version.title}
                    >
                      {version.title}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500">
                      <span>{version.slideCount} slides</span>
                      <span aria-hidden="true">·</span>
                      <span>{new Date(version.createdAt).toLocaleString()}</span>
                    </div>
                  </div>

                  <button
                    onClick={() => onLoadDeckVersion(version.versionId)}
                    disabled={loadingDeckVersion === version.versionId || version.versionId === deck?.versionId}
                    className={`shrink-0 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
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