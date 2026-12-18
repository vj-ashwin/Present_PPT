"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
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
import { toWorkspaceError, type WorkspaceError } from "./generation-error";
import { WorkspaceQuotaBanner } from "./quota-banner";
import { FREE_LIMIT_ZERO_CODE } from "@/config/limit-copy";
import type { QuotaSnapshot } from "@/lib/limits/quota-display";
import type { SlideGenerationProgress } from "@/lib/projects/progress";
import { usePaneState, PaneResizeHandle, CollapsedPaneStrip } from "./layout";
import { readDeckSlideCount } from "@/lib/projects/deck-summary";
import type { ProjectSummary, SourceSummary } from "@/lib/projects/types";

type CenterTab = "intake" | "outline" | "slides" | "editor";
type MobilePane = "sources" | "center" | "studio";

const CENTER_TABS: Array<{ id: CenterTab; label: string; step: number }> = [
  { id: "intake", label: "Intake", step: 1 },
  { id: "outline", label: "Outline", step: 2 },
  { id: "slides", label: "PPT Draft", step: 3 },
  { id: "editor", label: "PPT Editor", step: 4 },
];

const MOBILE_PANES: Array<{ id: MobilePane; label: string }> = [
  { id: "sources", label: "Sources" },
  { id: "center", label: "Workspace" },
  { id: "studio", label: "Studio" },
];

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
  const [studioError, setStudioError] = useState<WorkspaceError | null>(null);
  const [studioErrorRetry, setStudioErrorRetry] = useState<
    "generate-outline" | "regenerate-outline" | "generate-slides" | null
  >(null);
  const [mobilePane, setMobilePane] = useState<MobilePane>("center");
  const [sourceCount, setSourceCount] = useState(0);
  const [quota, setQuota] = useState<QuotaSnapshot | null>(null);

  const {
    leftCollapsed,
    rightCollapsed,
    leftWidth,
    rightWidth,
    hydrated,
    setLeft,
    setRight,
    setLeftWidth,
    setRightWidth,
  } = usePaneState();

  const leftWidthStart = useRef(leftWidth);
  const rightWidthStart = useRef(rightWidth);

  const refreshQuota = useCallback(() => {
    void apiFetch("/api/settings")
      .then(async (response) => {
        const body = (await response.json()) as { quota?: QuotaSnapshot };
        if (body.quota) setQuota(body.quota);
      })
      .catch(() => {
        // Quota display refresh must not interrupt the workspace; the server
        // quota gate still blocks unavailable actions.
      });
  }, []);

  const handleSourcesChange = useCallback((sources: SourceSummary[]) => {
    setSourceCount(sources.length);
  }, []);

  const handleIntakeSaved = useCallback(() => {
    // IntakeTab owns its saved confirmation; the workspace only needs to
    // keep the callback stable so its load effect does not re-run.
  }, []);

  const handleGapsChange = useCallback(() => {
    // Gap questions are rendered inside IntakeTab. Keep the callback stable.
  }, []);

  // Parse tab from URL on mount
  useEffect(() => {
    const tab = searchParams.get("tab") as CenterTab | null;
    if (tab && ["intake", "outline", "slides", "editor"].includes(tab)) {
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
      refreshQuota();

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
                  slideCount: readDeckSlideCount(record),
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
  }, [authLoading, projectId, refreshQuota, router, user]);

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
      <div className="px-3 pt-3 lg:px-4">
        <WorkspaceQuotaBanner quota={quota} />
      </div>
      {/* Mobile header: one pane at a time, never three squeezed columns */}
      <div className="border-b border-slate-200 bg-white lg:hidden">
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold text-slate-900">
              {project?.title ?? "Project"}
            </h1>
            <p className="mt-0.5 truncate text-xs text-slate-500">
              {project?.subject?.trim() || "Lecture workspace"}
            </p>
          </div>
          <span
            className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium ${
              outlineApproved
                ? "bg-emerald-50 text-emerald-700"
                : "bg-slate-100 text-slate-600"
            }`}
          >
            {outlineApproved ? "Approved" : "Draft"}
          </span>
        </div>

        <div
          className="grid grid-cols-3 gap-1 border-t border-slate-200 bg-slate-50 p-1.5"
          role="tablist"
          aria-label="Workspace pane"
        >
          {MOBILE_PANES.map((pane) => {
            const selected = mobilePane === pane.id;
            return (
              <button
                key={pane.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setMobilePane(pane.id)}
                className={`rounded-md px-2 py-1.5 text-sm font-medium transition-colors ${
                  selected
                    ? "border border-slate-200 bg-white text-slate-900 shadow-sm"
                    : "border border-transparent text-slate-600 hover:bg-white/60"
                }`}
              >
                {pane.id === "sources" && sourceCount > 0
                  ? `Sources (${sourceCount})`
                  : pane.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Desktop keeps three panes; compact screens show one pane at a time. */}
      <div className="flex flex-1 overflow-hidden">
        {/* Left Pane - Sources */}
        <aside
          style={{ "--pane-width": `${leftWidth}px` } as CSSProperties}
          className={`relative h-full w-full flex-col overflow-hidden bg-white transition-[width] duration-200 ease-out lg:flex lg:shrink-0 lg:border-r lg:border-slate-200 ${
            mobilePane === "sources" ? "flex" : "hidden"
          } ${leftCollapsed ? "lg:w-11" : "lg:w-[var(--pane-width)]"}`}
        >
          {leftCollapsed && (
            <div className="hidden h-full w-11 lg:flex">
              <CollapsedPaneStrip
                side="left"
                title="Sources"
                onExpand={() => setLeft(false)}
              />
            </div>
          )}
          <div
            className={`min-h-0 flex-1 flex-col ${
              leftCollapsed ? "lg:hidden" : "flex"
            }`}
          >
            <SourcesPane
              projectId={projectId}
              project={project}
              onCollapse={() => setLeft(true)}
              onSourcesChange={handleSourcesChange}
              quota={quota}
              onQuotaRefresh={refreshQuota}
            />
          </div>
          {!leftCollapsed && (
            <PaneResizeHandle
              side="right"
              onDragStart={() => {
                leftWidthStart.current = leftWidth;
              }}
              onDrag={(delta) => setLeftWidth(leftWidthStart.current + delta)}
            />
          )}
        </aside>

        {/* Center Pane - Workspace Tabs */}
        <section
          className={`min-w-0 flex-1 flex-col overflow-hidden lg:flex ${
            mobilePane === "center" ? "flex" : "hidden"
          }`}
        >
          <div className="border-b border-slate-200 bg-white">
            <div className="hidden items-center justify-between gap-4 px-5 pb-1 pt-3 lg:flex">
              <div className="min-w-0">
                <h1 className="truncate text-base font-semibold text-slate-900">
                  {project?.title ?? "Project"}
                </h1>
                <p className="mt-0.5 truncate text-xs text-slate-500">
                  {[
                    project?.subject?.trim(),
                    `${outline?.slides.length ?? 0} outline slides`,
                    deck ? `${deck.slides.length} deck slides` : "No deck yet",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <span
                className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium ${
                  outlineApproved
                    ? "bg-emerald-50 text-emerald-700"
                    : "bg-slate-100 text-slate-600"
                }`}
              >
                {outlineApproved ? "Outline approved" : "Outline draft"}
              </span>
            </div>

            <div
              className="flex items-center gap-1 overflow-x-auto px-3 pt-1 lg:px-4"
              role="tablist"
              aria-label="Workspace sections"
            >
              {CENTER_TABS.map((tab) => {
                const active = activeTab === tab.id;
                const disabled =
                  (tab.id === "slides" || tab.id === "editor") && !outlineApproved;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => handleTabChange(tab.id)}
                    disabled={disabled}
                    className={`flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-medium transition-colors ${
                      active
                        ? "border-blue-700 text-slate-900"
                        : disabled
                          ? "cursor-not-allowed border-transparent text-slate-300"
                          : "border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-900"
                    }`}
                  >
                    <span
                      className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] ${
                        active
                          ? "bg-blue-700 text-white"
                          : disabled
                            ? "bg-slate-100 text-slate-300"
                            : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {tab.step}
                    </span>
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-hidden">
            {activeTab === "intake" && (
              <IntakeTab
                projectId={projectId}
                onSave={handleIntakeSaved}
                onGapsChange={handleGapsChange}
                quota={quota}
                onQuotaRefresh={refreshQuota}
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
                quota={quota}
                onQuotaRefresh={refreshQuota}
              />
            )}
            <div
              className={`h-full min-h-0 ${
                activeTab === "slides" || activeTab === "editor" ? "" : "hidden"
              }`}
            >
              <SlidesTab
                mode={activeTab === "editor" ? "editor" : "draft"}
                onOpenEditor={() => handleTabChange("editor")}
                projectId={projectId}
                projectSubject={
                  project?.subject?.trim() || project?.title?.trim() || ""
                }
                projectThemeId={project?.slideThemeId ?? null}
                projectCustomTheme={project?.customSlideTheme ?? null}
                deck={deck}
                locked={!outlineApproved}
                active={activeTab === "slides" || activeTab === "editor"}
                onDeckChange={setDeck}
                onThemeChange={(themeId, customTheme) => {
                  setProject((prev) =>
                    prev
                      ? {
                          ...prev,
                          slideThemeId: themeId,
                          customSlideTheme: customTheme,
                        }
                      : prev,
                  );
                }}
                slideGeneration={
                  activeGeneration === "generate-slides" ? slideProgress : null
                }
                progressNow={now}
                quota={quota}
                onQuotaRefresh={refreshQuota}
              />
            </div>
          </div>
        </section>

        {/* Right Pane - Studio & History */}
        <aside
          style={{ "--pane-width": `${rightWidth}px` } as CSSProperties}
          className={`relative h-full w-full flex-col overflow-hidden bg-white transition-[width] duration-200 ease-out lg:flex lg:shrink-0 lg:border-l lg:border-slate-200 ${
            mobilePane === "studio" ? "flex" : "hidden"
          } ${rightCollapsed ? "lg:w-11" : "lg:w-[var(--pane-width)]"}`}
        >
          {rightCollapsed && (
            <div className="hidden h-full w-11 lg:flex">
              <CollapsedPaneStrip
                side="right"
                title="Studio"
                onExpand={() => setRight(false)}
              />
            </div>
          )}
          <div
            className={`min-h-0 flex-1 flex-col ${
              rightCollapsed ? "lg:hidden" : "flex"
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
              onRetry={studioErrorRetry ? handleStudioRetry : undefined}
              onDismissError={() => {
                setStudioError(null);
                setStudioErrorRetry(null);
              }}
              onCollapse={() => setRight(true)}
              quota={quota}
              history={history}
            />
          </div>
          {!rightCollapsed && (
            <PaneResizeHandle
              side="left"
              onDragStart={() => {
                rightWidthStart.current = rightWidth;
              }}
              onDrag={(delta) => setRightWidth(rightWidthStart.current - delta)}
            />
          )}
        </aside>
      </div>
    </main>
  );
}