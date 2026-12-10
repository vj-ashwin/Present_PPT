"use client";

import { useState, useEffect } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { LoadingState } from "@/components/ui/loading-state";
import { useRequireAuth } from "@/components/ui/use-auth";
import { apiFetch, ApiClientError } from "@/lib/api/client";
import { OutlineSchema, type Outline } from "@/lib/validation/outline-schema";
import { SlideDeckSchema, type DeckWithMeta } from "@/lib/validation/slide-schema";
import { SourcesPane } from "./sources-pane";
import { IntakeTab } from "./intake-tab";
import { OutlineTab } from "./outline-tab";
import { SlidesTab } from "./slides-tab";
import { StudioPane, type ActiveGeneration } from "./studio-pane";
import type { SlideGenerationProgress } from "@/lib/projects/progress";
import {
  usePaneState,
  PaneToggle,
  PaneResizeHandle,
  CollapsedPaneStrip,
} from "./layout";
import type { ProjectSummary } from "@/lib/projects/types";

type CenterTab = "intake" | "outline" | "slides";

interface OutlineWithMeta extends Outline {
  id: string;
  approved: boolean;
  createdAt: string;
  generationProvider?: string | null;
  generationModel?: string | null;
}

interface HistoryEntry {
  id: string;
  title: string;
  slideCount: number;
  approved: boolean;
  createdAt: string;
  generationProvider?: string | null;
  generationModel?: string | null;
}

interface DeckEntry {
  versionId: string;
  title: string;
  slideCount: number;
  createdAt: string;
  generationProvider?: string | null;
  generationModel?: string | null;
}

/**
 * The API returns the outline data plus version metadata (`id`, `approved`,
 * timestamps). Keep that metadata alongside the validated outline instead of
 * casting the raw response, so a malformed payload fails visibly.
 */
function toOutlineWithMeta(raw: unknown): OutlineWithMeta | null {
  const parsed = OutlineSchema.safeParse(raw);
  if (!parsed.success) return null;

  const record = (raw ?? {}) as Record<string, unknown>;

  return {
    ...parsed.data,
    id: typeof record.id === "string" ? record.id : "",
    approved: record.approved === true,
    createdAt: typeof record.createdAt === "string" ? record.createdAt : "",
    generationProvider:
      typeof record.generationProvider === "string"
        ? record.generationProvider
        : null,
    generationModel:
      typeof record.generationModel === "string"
        ? record.generationModel
        : null,
  };
}

function toDeckWithMeta(raw: unknown): DeckWithMeta | null {
  const parsed = SlideDeckSchema.safeParse(raw);
  if (!parsed.success) return null;

  const record = (raw ?? {}) as Record<string, unknown>;

  return {
    ...parsed.data,
    versionId: typeof record.versionId === "string" ? record.versionId : "",
    createdAt: typeof record.createdAt === "string" ? record.createdAt : "",
    generationProvider:
      typeof record.generationProvider === "string"
        ? record.generationProvider
        : null,
    generationModel:
      typeof record.generationModel === "string"
        ? record.generationModel
        : null,
    slideCount: Array.isArray(record.slides) ? record.slides.length : 0,
  };
}

export function WorkspacePage({ projectId }: { projectId: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, loading: authLoading } = useRequireAuth();

  const [project, setProject] = useState<ProjectSummary | null>(null);
  const [outline, setOutline] = useState<OutlineWithMeta | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [deck, setDeck] = useState<DeckWithMeta | null>(null);
  const [deckHistory, setDeckHistory] = useState<DeckEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<CenterTab>("intake");
  const [activeGeneration, setActiveGeneration] =
    useState<ActiveGeneration | null>(null);
  const [slideProgress, setSlideProgress] =
    useState<SlideGenerationProgress | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [loadingVersion, setLoadingVersion] = useState<string | null>(null);
  const [loadingDeckVersion, setLoadingDeckVersion] = useState<string | null>(null);
  const [studioError, setStudioError] = useState<string | null>(null);

  const {
    leftCollapsed,
    rightCollapsed,
    hydrated,
    toggleLeft,
    toggleRight,
    setLeft,
    setRight,
  } = usePaneState();

  // Parse tab from URL on mount
  useEffect(() => {
    const tab = searchParams.get("tab") as CenterTab | null;
    if (tab && ["intake", "outline", "slides"].includes(tab)) {
      // Defer to next tick to avoid synchronous setState in effect
      setTimeout(() => setActiveTab(tab), 0);
    }
  }, [searchParams]);

  // Poll only the lightweight progress document while slides are generating.
  useEffect(() => {
    if (activeGeneration !== "generate-slides") return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const poll = async () => {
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
          timer = setTimeout(() => void poll(), 1500);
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

  // Load project, outline, and deck data
  useEffect(() => {
    if (authLoading || !user || !projectId) return;

    let cancelled = false;

    const loadData = async () => {
      setLoading(true);
      setError(null);

      try {
        const [projectResponse, outlineResponse, deckResponse] = await Promise.all([
          apiFetch(`/api/projects/${projectId}`),
          apiFetch(`/api/projects/${projectId}/outline`),
          apiFetch(`/api/projects/${projectId}/slides`),
        ]);

        const projectBody = (await projectResponse.json()) as {
          project?: ProjectSummary;
        };
        const outlineBody = (await outlineResponse.json()) as {
          outline?: unknown;
          history?: unknown[];
        };
        const deckBody = (await deckResponse.json()) as {
          deck?: unknown;
          history?: unknown[];
        };

        if (cancelled) return;

        if (!projectBody.project) {
          throw new Error("The project response was incomplete.");
        }

        setProject(projectBody.project);

        if (outlineBody.outline) {
          const parsed = toOutlineWithMeta(outlineBody.outline);
          if (parsed) {
            setOutline(parsed);
          }
        }

        if (Array.isArray(outlineBody.history)) {
          setHistory(outlineBody.history as HistoryEntry[]);
        }

        if (deckBody.deck) {
          const parsed = toDeckWithMeta(deckBody.deck);
          if (parsed) {
            setDeck(parsed);
          }
        }

        if (Array.isArray(deckBody.history)) {
          setDeckHistory(
            deckBody.history
              .map((d: unknown) => {
                const record = (d ?? {}) as Record<string, unknown>;
                return {
                  versionId: typeof record.versionId === "string" ? record.versionId : "",
                  title: typeof record.title === "string" ? record.title : "Untitled deck",
                  slideCount: Array.isArray(record.slides) ? record.slides.length : 0,
                  createdAt: typeof record.createdAt === "string" ? record.createdAt : "",
                  generationProvider:
                    typeof record.generationProvider === "string"
                      ? record.generationProvider
                      : null,
                  generationModel:
                    typeof record.generationModel === "string"
                      ? record.generationModel
                      : null,
                };
              })
              .filter((d) => d.versionId),
          );
        }
      } catch (err) {
        if (!cancelled) {
          if (err instanceof ApiClientError && err.status === 401) {
            router.replace("/signin");
            return;
          }
          setError(err instanceof Error ? err.message : "Failed to load workspace.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    loadData();

    return () => {
      cancelled = true;
    };
  }, [authLoading, projectId, router, user]);

  const handleTabChange = (tab: CenterTab) => {
    setActiveTab(tab);
    const params = new URLSearchParams(searchParams);
    params.set("tab", tab);
    router.replace(`/projects/${projectId}?${params.toString()}`);
  };

  const handleGenerateOutline = async () => {
    if (activeGeneration) return;
    setActiveGeneration("generate-outline");
    setStudioError(null);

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

      handleTabChange("outline");
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace("/signin");
        return;
      }
      console.error("Generate outline failed:", err);
      setStudioError(
        err instanceof Error ? err.message : "Failed to generate outline.",
      );
    } finally {
      setActiveGeneration(null);
    }
  };

  const handleRegenerateOutline = async () => {
    if (activeGeneration) return;
    setActiveGeneration("regenerate-outline");
    setStudioError(null);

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

      handleTabChange("outline");
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace("/signin");
        return;
      }
      console.error("Regenerate outline failed:", err);
      setStudioError(
        err instanceof Error ? err.message : "Failed to regenerate outline.",
      );
    } finally {
      setActiveGeneration(null);
    }
  };

  const handleLoadVersion = async (outlineId: string) => {
    if (loadingVersion || activeGeneration) return;
    setLoadingVersion(outlineId);
    setStudioError(null);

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
        err instanceof Error ? err.message : "Failed to load outline version.",
      );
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

      handleTabChange("slides");
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace("/signin");
        return;
      }
      console.error("Generate slides failed:", err);
      setStudioError(
        err instanceof Error ? err.message : "Failed to generate slides.",
      );
    } finally {
      setActiveGeneration(null);
    }
  };

  const handleLoadDeckVersion = async (versionId: string) => {
    if (loadingDeckVersion || activeGeneration) return;
    setLoadingDeckVersion(versionId);
    setStudioError(null);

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
      setStudioError(
        err instanceof Error ? err.message : "Failed to load deck version.",
      );
    } finally {
      setLoadingDeckVersion(null);
    }
  };

  const handleApprove = () => {
    // The OutlineTab calls the API and reports the approved outline back.
    if (outline) {
      setOutline({ ...outline, approved: true });
    }
  };

  const outlineApproved = outline?.approved === true;

  if (authLoading || loading) {
    return (
      <main className="mx-auto max-w-full px-6 py-8">
        <LoadingState label="Loading workspace…" />
      </main>
    );
  }

  if (!hydrated) {
    return (
      <main className="mx-auto max-w-full px-6 py-8">
        <LoadingState label="Restoring layout…" />
      </main>
    );
  }

  if (error) {
    return (
      <main className="mx-auto max-w-full px-6 py-8">
        <div
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          {error}
          <button
            type="button"
            onClick={() => router.refresh()}
            className="mt-3 font-medium underline underline-offset-4"
          >
            Try again
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="h-[calc(100vh-4rem)] flex flex-col overflow-hidden">
      {/* Top bar - mobile pane switcher */}
      <div className="lg:hidden border-b border-slate-200 bg-white">
        <div className="flex items-center justify-between px-4 py-2">
          <h1 className="font-semibold text-slate-900 truncate">
            {project?.title ?? "Project"}
          </h1>
          <div className="flex items-center gap-2">
            <PaneToggle
              collapsed={leftCollapsed}
              onClick={toggleLeft}
              aria-label="Toggle Sources pane"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 19.5A2.5 2.5 0 016.5 17H20" />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6.5 2H20v20H6.5A2.5 2.5 0 014 19.5v-15A2.5 2.5 0 016.5 2z" />
              </svg>
            </PaneToggle>
            <PaneToggle
              collapsed={rightCollapsed}
              onClick={toggleRight}
              aria-label="Toggle Studio pane"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4" />
              </svg>
            </PaneToggle>
          </div>
        </div>
        <div className="border-t border-slate-200 px-4 py-2">
          <div className="flex gap-1 overflow-x-auto pb-2" role="tablist">
            <button
              role="tab"
              aria-selected={activeTab === "intake"}
              onClick={() => handleTabChange("intake")}
              className={`shrink-0 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                activeTab === "intake"
                  ? "bg-blue-700 text-white"
                  : "text-slate-700 hover:bg-slate-100"
              }`}
            >
              1. Intake
            </button>
            <button
              role="tab"
              aria-selected={activeTab === "outline"}
              onClick={() => handleTabChange("outline")}
              className={`shrink-0 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                activeTab === "outline"
                  ? "bg-blue-700 text-white"
                  : "text-slate-700 hover:bg-slate-100"
              }`}
            >
              2. Outline
            </button>
            <button
              role="tab"
              aria-selected={activeTab === "slides"}
              onClick={() => handleTabChange("slides")}
              disabled={!outlineApproved}
              className={`shrink-0 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                activeTab === "slides"
                  ? "bg-blue-700 text-white"
                  : !outlineApproved
                  ? "text-slate-400 cursor-not-allowed"
                  : "text-slate-700 hover:bg-slate-100"
              }`}
            >
              3. Slides
            </button>
          </div>
        </div>
      </div>

      {/* Three-pane layout */}
      <div className="flex-1 flex overflow-hidden relative">
        {/* Left Pane - Sources */}
        <aside
          className={`relative flex h-full flex-shrink-0 flex-col overflow-hidden border-r border-slate-200 bg-white transition-[width] duration-200 ease-out ${
            leftCollapsed ? "w-11" : "w-72 lg:w-80"
          }`}
        >
          {leftCollapsed && (
            <CollapsedPaneStrip
              side="left"
              title="Sources"
              onExpand={() => setLeft(false)}
            />
          )}
          <div
            className={`min-h-0 flex-1 flex-col ${
              leftCollapsed ? "hidden" : "flex"
            }`}
          >
            <SourcesPane
              projectId={projectId}
              project={project}
              onCollapse={() => setLeft(true)}
            />
          </div>
          {!leftCollapsed && (
            <PaneResizeHandle
              onDrag={(delta) => {
                // In a real implementation, this would adjust pane widths
                // For now, just toggle collapse if dragged far enough
                if (delta < -100) setLeft(true);
              }}
              vertical
            />
          )}
        </aside>

        {/* Center Pane - Workspace Tabs */}
        <section className="flex-1 flex flex-col min-w-0 overflow-hidden">
          {/* Desktop tab bar */}
          <div className="hidden lg:flex lg:border-b lg:border-slate-200 lg:bg-white">
            <div className="flex gap-1 px-4" role="tablist">
              <button
                role="tab"
                aria-selected={activeTab === "intake"}
                onClick={() => handleTabChange("intake")}
                className={`shrink-0 rounded-t-md px-4 py-2 text-sm font-medium transition-colors ${
                  activeTab === "intake"
                    ? "bg-blue-700 text-white border-b-2 border-blue-700"
                    : "text-slate-700 hover:bg-slate-100 border-b-2 border-transparent"
                }`}
              >
                1. Intake
              </button>
              <button
                role="tab"
                aria-selected={activeTab === "outline"}
                onClick={() => handleTabChange("outline")}
                className={`shrink-0 rounded-t-md px-4 py-2 text-sm font-medium transition-colors ${
                  activeTab === "outline"
                    ? "bg-blue-700 text-white border-b-2 border-blue-700"
                    : "text-slate-700 hover:bg-slate-100 border-b-2 border-transparent"
                }`}
              >
                2. Outline
              </button>
              <button
                role="tab"
                aria-selected={activeTab === "slides"}
                onClick={() => handleTabChange("slides")}
                disabled={!outlineApproved}
                className={`shrink-0 rounded-t-md px-4 py-2 text-sm font-medium transition-colors ${
                  activeTab === "slides"
                    ? "bg-blue-700 text-white border-b-2 border-blue-700"
                    : !outlineApproved
                    ? "text-slate-400 cursor-not-allowed border-b-2 border-transparent"
                    : "text-slate-700 hover:bg-slate-100 border-b-2 border-transparent"
                }`}
              >
                3. Slides
              </button>
            </div>
          </div>

          {/* Tab panels - scrollable content */}
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {/* Tab content - scrollable */}
            <div className="flex-1 min-h-0 overflow-y-auto">
              {activeTab === "intake" && (
                <IntakeTab
                  projectId={projectId}
                  onSave={() => {}}
                  onGapsChange={() => {}}
                />
              )}
              {activeTab === "outline" && (
                <OutlineTab
                  projectId={projectId}
                  projectSubject={
                    project?.subject?.trim() || project?.title?.trim() || ""
                  }
                  outline={outline}
                  onApprove={handleApprove}
                  onOutlineChange={setOutline}
                  onHistoryChange={setHistory}
                />
              )}
              <div
                className={
                  activeTab === "slides" ? "h-full min-h-0" : "hidden"
                }
              >
                <SlidesTab
                  projectId={projectId}
                  projectSubject={
                    project?.subject?.trim() || project?.title?.trim() || ""
                  }
                  projectThemeId={project?.slideThemeId ?? null}
                  projectCustomTheme={project?.customSlideTheme ?? null}
                  deck={deck}
                  locked={!outlineApproved}
                  active={activeTab === "slides"}
                  onDeckChange={setDeck}
                  onThemeChange={(themeId, customTheme) => {
                    setProject((prev) =>
                      prev
                        ? { ...prev, slideThemeId: themeId, customSlideTheme: customTheme }
                        : prev,
                    );
                  }}
                  slideGeneration={
                    activeGeneration === "generate-slides"
                      ? slideProgress
                      : null
                  }
                  progressNow={now}
                />
              </div>
            </div>
          </div>
        </section>

        {/* Right Pane - Studio & History */}
        <aside
          className={`relative flex h-full flex-shrink-0 flex-col overflow-hidden border-l border-slate-200 bg-white transition-[width] duration-200 ease-out ${
            rightCollapsed ? "w-11" : "w-72 lg:w-80"
          }`}
        >
          {rightCollapsed && (
            <CollapsedPaneStrip
              side="right"
              title="Studio"
              onExpand={() => setRight(false)}
            />
          )}
          <div
            className={`min-h-0 flex-1 flex-col ${
              rightCollapsed ? "hidden" : "flex"
            }`}
          >
            <StudioPane
              projectId={projectId}
              outline={outline}
              deck={deck}
              deckHistory={deckHistory}
              onGenerateOutline={handleGenerateOutline}
              onRegenerateOutline={handleRegenerateOutline}
              onLoadOutlineVersion={handleLoadVersion}
              onGenerateSlides={handleGenerateSlides}
              onLoadDeckVersion={handleLoadDeckVersion}
              activeGeneration={activeGeneration}
              slideProgress={slideProgress}
              now={now}
              loadingVersion={loadingVersion}
              loadingDeckVersion={loadingDeckVersion}
              error={studioError}
              onDismissError={() => setStudioError(null)}
              onCollapse={() => setRight(true)}
              history={history}
            />
          </div>
          {!rightCollapsed && (
            <PaneResizeHandle
              onDrag={(delta) => {
                if (delta > 100) setRight(true);
              }}
              vertical
            />
          )}
        </aside>
      </div>

      {/* Mobile pane toggles */}
      <PaneToggle
        collapsed={leftCollapsed}
        onClick={toggleLeft}
        aria-label="Toggle Sources pane"
      >
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 19.5A2.5 2.5 0 016.5 17H20" />
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6.5 2H20v20H6.5A2.5 2.5 0 014 19.5v-15A2.5 2.5 0 016.5 2z" />
        </svg>
      </PaneToggle>
      <PaneToggle
        collapsed={rightCollapsed}
        onClick={toggleRight}
        aria-label="Toggle Studio pane"
      >
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4" />
        </svg>
      </PaneToggle>
    </main>
  );
}