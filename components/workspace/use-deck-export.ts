"use client";

import { useCallback, useState } from "react";
import { apiFetch, ApiClientError } from "@/lib/api/client";
import {
  EXPORT_DOWNLOAD_START,
  EXPORT_SERVER_START,
  readExportBlob,
} from "@/lib/api/export-download";
import { fitPngBudget, rasterizeAllDeckDiagrams } from "@/lib/visuals/mermaid-rasterize";
import type { DeckWithMeta } from "@/lib/validation/slide-schema";

export interface ExportProgress {
  label: string;
  percent: number;
  remainingSeconds: number | null;
}

interface StoredExport {
  downloadUrl: string;
  filename: string;
  warnings: string[];
}

/** Vercel rejects request bodies above about 4.5 MB. */
const MAX_DIAGRAM_CHARS = 3_500_000;

function filenameFrom(disposition: string | null): string {
  const encoded = disposition?.match(/filename\*=UTF-8''([^;]+)/)?.[1];
  if (encoded) return decodeURIComponent(encoded);
  return disposition?.match(/filename="([^"]+)"/)?.[1] ?? "lecture-deck.pptx";
}

interface UseDeckExportOptions {
  projectId: string;
  deck: DeckWithMeta | null;
  onNotice: (message: string | null) => void;
  onUnauthorized: () => void;
}

/** Shared by the Studio pane and the PPT Editor so both export identically. */
export function useDeckExport({
  projectId,
  deck,
  onNotice,
  onUnauthorized,
}: UseDeckExportOptions) {
  const [exporting, setExporting] = useState(false);
  const [progress, setExportProgress] = useState<ExportProgress | null>(null);


  // The server step has no progress events, so its share of the bar follows
  // an estimate based on how many images must be fetched; the other steps
  // report real counts.
  const runServerPhase = useCallback(async (
    deckForExport: DeckWithMeta,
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
  }, [projectId]);

  const run = useCallback(async () => {
    if (!deck || exporting) return;

    setExporting(true);
    onNotice(null);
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

      const response = await runServerPhase(
        deck,
        await fitPngBudget(mermaidPngDataUrls, MAX_DIAGRAM_CHARS),
      );

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new ApiClientError(
          errorData.error ?? `Export failed with status ${response.status}`,
          response.status,
        );
      }

      // Large files come from private storage through a short-lived link.
      const stored = response.headers
        .get("Content-Type")
        ?.includes("application/json")
        ? ((await response.json()) as StoredExport)
        : null;
      const file = stored ? await fetch(stored.downloadUrl) : response;
      if (!file.ok) {
        throw new Error("The finished file could not be downloaded. Export it again.");
      }

      const blob = await readExportBlob(file, (percent, remainingSeconds) =>
        setExportProgress({ label: "Downloading", percent, remainingSeconds }),
      );
      setExportProgress({ label: "Done", percent: 100, remainingSeconds: 0 });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download =
        stored?.filename ??
        filenameFrom(response.headers.get("Content-Disposition"));
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      const warningHeader = response.headers.get("X-Export-Warnings");
      let warnings: string[] = stored?.warnings ?? [];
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

      onNotice(
        warnings.length > 0
          ? `Exported "${deck.title}" as .pptx with warnings: ${warnings.join(" ")}`
          : `Exported "${deck.title}" as .pptx successfully.`,
      );
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) {
        onUnauthorized();
        return;
      }
      onNotice(
        error instanceof Error
          ? `Export failed: ${error.message}`
          : "Export failed. Please try again.",
      );
    } finally {
      setExporting(false);
      setExportProgress(null);
    }
  }, [deck, exporting, onNotice, onUnauthorized, runServerPhase]);

  return { exporting, progress, run };
}
