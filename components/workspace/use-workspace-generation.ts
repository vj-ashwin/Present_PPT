"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { FREE_LIMIT_ZERO_CODE } from "@/config/limit-copy";
import { apiFetch, ApiClientError } from "@/lib/api/client";
import type { SlideGenerationProgress } from "@/lib/projects/progress";
import { toWorkspaceError, type WorkspaceError } from "./generation-error";
import type { ActiveGeneration } from "./studio-pane";
import type { WorkspaceData } from "./use-workspace-data";
import {
  toDeckWithMeta,
  toOutlineWithMeta,
  type CenterTab,
  type DeckEntry,
  type HistoryEntry,
} from "./workspace-data";

const PROGRESS_POLL_MS = 3_000;

interface WorkspaceGenerationOptions {
  projectId: string;
  data: Pick<
    WorkspaceData,
    | "outline"
    | "setOutline"
    | "setHistory"
    | "setDeck"
    | "setDeckHistory"
    | "refreshQuota"
  >;
  activeTab: CenterTab;
  handleTabChange: (tab: CenterTab) => void;
}

/** The Studio actions: generate, regenerate, and restore outlines and decks. */
export function useWorkspaceGeneration({
  projectId,
  data: { outline, setOutline, setHistory, setDeck, setDeckHistory, refreshQuota },
  activeTab,
  handleTabChange,
}: WorkspaceGenerationOptions) {
  const router = useRouter();
  const [activeGeneration, setActiveGeneration] =
    useState<ActiveGeneration | null>(null);
  const [slideProgress, setSlideProgress] =
    useState<SlideGenerationProgress | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [loadingVersion, setLoadingVersion] = useState<string | null>(null);
  const [loadingDeckVersion, setLoadingDeckVersion] = useState<string | null>(null);
  const [studioError, setStudioError] = useState<WorkspaceError | null>(null);
  const [studioErrorRetry, setStudioErrorRetry] = useState<
    "generate-outline" | "regenerate-outline" | "generate-slides" | null
  >(null);

  // Poll only the lightweight progress document while slides are generating.
  useEffect(() => {
    if (activeGeneration !== "generate-slides") return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const poll = async () => {
      if (document.hidden) {
        timer = setTimeout(() => void poll(), PROGRESS_POLL_MS);
        return;
      }
      try {
        const response = await apiFetch(
          `/api/projects/${projectId}/slides?progress=1`,
        );
        const body = (await response.json()) as {
          progress?: SlideGenerationProgress | null;
        };

        if (!cancelled && body.progress) {
          setSlideProgress(body.progress);
        }
      } catch (error) {
        if (error instanceof ApiClientError && error.status === 401) {
          cancelled = true;
          router.replace("/signin");
          return;
        }
        // A progress read must never interrupt the generation request.
      } finally {
        if (!cancelled) {
          timer = setTimeout(() => void poll(), PROGRESS_POLL_MS);
        }
      }
    };

    timer = setTimeout(() => void poll(), 800);

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [activeGeneration, projectId, router]);

  // Tick the clock so the estimate counts down between progress polls.
  useEffect(() => {
    if (activeGeneration !== "generate-slides") return;
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [activeGeneration]);

  const handleGenerateOutline = async () => {
    if (activeGeneration) return;
    setActiveGeneration("generate-outline");
    setStudioError(null);
    setStudioErrorRetry(null);

    try {
      const response = await apiFetch(`/api/projects/${projectId}/outline`, {
        method: "POST",
        body: JSON.stringify({}),
      });

      const data = (await response.json()) as { outline?: unknown; history?: unknown[] };
      const parsed = toOutlineWithMeta(data.outline);
      if (!parsed) throw new Error("Generated outline failed validation.");

      setOutline(parsed);

      if (Array.isArray(data.history)) {
        setHistory(data.history as HistoryEntry[]);
      }

      refreshQuota();
      handleTabChange("outline");
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace("/signin");
        return;
      }
      console.error("Generate outline failed:", err);
      const workspaceError = toWorkspaceError(err, "Failed to generate outline.");
      setStudioError(workspaceError);
      if (
        workspaceError.code === FREE_LIMIT_ZERO_CODE ||
        workspaceError.code === "QUOTA_EXCEEDED"
      ) {
        refreshQuota();
      }
      setStudioErrorRetry(
        workspaceError.code === FREE_LIMIT_ZERO_CODE ? null : "generate-outline",
      );
    } finally {
      setActiveGeneration(null);
    }
  };

  const handleRegenerateOutline = async () => {
    if (activeGeneration) return;
    setActiveGeneration("regenerate-outline");
    setStudioError(null);
    setStudioErrorRetry(null);

    try {
      const response = await apiFetch(`/api/projects/${projectId}/outline`, {
        method: "PUT",
        body: JSON.stringify({ action: "regenerate" }),
      });

      const data = (await response.json()) as { outline?: unknown; history?: unknown[] };
      const parsed = toOutlineWithMeta(data.outline);
      if (!parsed) throw new Error("Regenerated outline failed validation.");

      setOutline(parsed);

      if (Array.isArray(data.history)) {
        setHistory(data.history as HistoryEntry[]);
      }

      refreshQuota();
      handleTabChange("outline");
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace("/signin");
        return;
      }
      console.error("Regenerate outline failed:", err);
      const workspaceError = toWorkspaceError(err, "Failed to regenerate outline.");
      setStudioError(workspaceError);
      if (
        workspaceError.code === FREE_LIMIT_ZERO_CODE ||
        workspaceError.code === "QUOTA_EXCEEDED"
      ) {
        refreshQuota();
      }
      setStudioErrorRetry(
        workspaceError.code === FREE_LIMIT_ZERO_CODE ? null : "regenerate-outline",
      );
    } finally {
      setActiveGeneration(null);
    }
  };

  const handleLoadVersion = async (outlineId: string) => {
    if (loadingVersion || activeGeneration) return;
    setLoadingVersion(outlineId);
    setStudioError(null);
    setStudioErrorRetry(null);

    try {
      const response = await apiFetch(`/api/projects/${projectId}/outline`, {
        method: "PUT",
        body: JSON.stringify({ action: "load-version", outlineId }),
      });

      const data = (await response.json()) as { outline?: unknown; history?: unknown[] };
      const parsed = toOutlineWithMeta(data.outline);
      if (!parsed) throw new Error("Loaded outline failed validation.");

      setOutline(parsed);

      if (Array.isArray(data.history)) {
        setHistory(data.history as HistoryEntry[]);
      }

      // Show the loaded outline immediately, without a page refresh.
      if (activeTab !== "outline") {
        handleTabChange("outline");
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace("/signin");
        return;
      }
      console.error("Load outline version failed:", err);
      setStudioError(
        toWorkspaceError(err, "Failed to load outline version."),
      );
      setStudioErrorRetry(null);
    } finally {
      setLoadingVersion(null);
    }
  };

  const handleGenerateSlides = async () => {
    if (activeGeneration) return;

    const totalSlides = outline?.slides.length ?? 0;
    const startedAt = new Date().toISOString();

    setActiveGeneration("generate-slides");
    setSlideProgress({
      stage: "generating",
      slidesCompleted: 0,
      totalSlides,
      currentBatch: 0,
      totalBatches: 0,
      startedAt,
      updatedAt: startedAt,
      error: null,
    });
    setNow(Date.now());
    setStudioError(null);
    setStudioErrorRetry(null);

    try {
      const response = await apiFetch(`/api/projects/${projectId}/slides`, {
        method: "POST",
        body: JSON.stringify({}),
      });

      const data = (await response.json()) as {
        deck?: unknown;
        history?: unknown[];
        provider?: string;
        model?: string;
        passagesUsed?: number;
        warnings?: string[];
      };

      const parsed = toDeckWithMeta(data.deck);
      if (!parsed) throw new Error("Generated deck failed validation.");

      setDeck(parsed);

      if (Array.isArray(data.history)) {
        setDeckHistory(data.history as DeckEntry[]);
      }

      if (Array.isArray(data.warnings) && data.warnings.length > 0) {
        console.warn("Slide generation used outline fallback:", data.warnings);
      }

      refreshQuota();
      handleTabChange("slides");
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace("/signin");
        return;
      }
      console.error("Generate slides failed:", err);
      const workspaceError = toWorkspaceError(err, "Failed to generate slides.");
      setStudioError(workspaceError);
      if (
        workspaceError.code === FREE_LIMIT_ZERO_CODE ||
        workspaceError.code === "QUOTA_EXCEEDED"
      ) {
        refreshQuota();
      }
      setStudioErrorRetry(
        workspaceError.code === FREE_LIMIT_ZERO_CODE ? null : "generate-slides",
      );
    } finally {
      setActiveGeneration(null);
    }
  };

  const handleLoadDeckVersion = async (versionId: string) => {
    if (loadingDeckVersion || activeGeneration) return;
    setLoadingDeckVersion(versionId);
    setStudioError(null);
    setStudioErrorRetry(null);

    try {
      const response = await apiFetch(`/api/projects/${projectId}/slides`, {
        method: "PUT",
        body: JSON.stringify({ action: "load-version", versionId }),
      });

      const data = (await response.json()) as { deck?: unknown; history?: unknown[] };
      const parsed = toDeckWithMeta(data.deck);
      if (!parsed) throw new Error("Loaded deck failed validation.");

      setDeck(parsed);

      if (Array.isArray(data.history)) {
        setDeckHistory(data.history as DeckEntry[]);
      }

      if (activeTab !== "slides") {
        handleTabChange("slides");
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace("/signin");
        return;
      }
      console.error("Load deck version failed:", err);
      setStudioError(toWorkspaceError(err, "Failed to load deck version."));
      setStudioErrorRetry(null);
    } finally {
      setLoadingDeckVersion(null);
    }
  };

  const handleStudioRetry = () => {
    if (studioErrorRetry === "generate-outline") void handleGenerateOutline();
    else if (studioErrorRetry === "regenerate-outline") {
      void handleRegenerateOutline();
    } else if (studioErrorRetry === "generate-slides") {
      void handleGenerateSlides();
    }
  };

  const dismissStudioError = () => {
    setStudioError(null);
    setStudioErrorRetry(null);
  };

  return {
    activeGeneration,
    slideProgress,
    now,
    loadingVersion,
    loadingDeckVersion,
    studioError,
    canRetry: studioErrorRetry !== null,
    handleGenerateOutline,
    handleRegenerateOutline,
    handleLoadVersion,
    handleGenerateSlides,
    handleLoadDeckVersion,
    handleStudioRetry,
    dismissStudioError,
  };
}
