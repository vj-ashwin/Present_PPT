"use client";

import { useState, useEffect } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { LoadingState } from "@/components/ui/loading-state";
import { Spinner } from "@/components/ui/spinner";
import { useRequireAuth } from "@/components/ui/use-auth";
import { apiFetch, ApiClientError } from "@/lib/api/client";
import { OutlineSchema, type Outline } from "@/lib/validation/outline-schema";
import { SourcesPane } from "./sources-pane";
import { IntakeTab } from "./intake-tab";
import { OutlineTab } from "./outline-tab";
import { SlidesTab } from "./slides-tab";
import { StudioPane } from "./studio-pane";
import {
  usePaneState,
  PaneToggle,
  PaneHeader,
  PaneResizeHandle,
} from "./layout";
import type { ProjectSummary, SourceSummary } from "@/lib/projects/types";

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

export function WorkspacePage({ projectId }: { projectId: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, loading: authLoading } = useRequireAuth();

  const [project, setProject] = useState<ProjectSummary | null>(null);
  const [outline, setOutline] = useState<OutlineWithMeta | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [sources, setSources] = useState<SourceSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<CenterTab>("intake");

  const { leftCollapsed, rightCollapsed, hydrated, toggleLeft, toggleRight } =
    usePaneState();

  // Parse tab from URL on mount
  useEffect(() => {
    const tab = searchParams.get("tab") as CenterTab | null;
    if (tab && ["intake", "outline", "slides"].includes(tab)) {
      // Defer to next tick to avoid synchronous setState in effect
      setTimeout(() => setActiveTab(tab), 0);
    }
  }, [searchParams]);

  // Load project and outline data
  useEffect(() => {
    if (authLoading || !user || !projectId) return;

    let cancelled = false;

    const loadData = async () => {
      setLoading(true);
      setError(null);

      try {
        const [projectResponse, outlineResponse] = await Promise.all([
          apiFetch(`/api/projects/${projectId}`),
          apiFetch(`/api/projects/${projectId}/outline`),
        ]);

        const projectBody = (await projectResponse.json()) as {
          project?: ProjectSummary;
        };
        const outlineBody = (await outlineResponse.json()) as {
          outline?: unknown;
          history?: unknown[];
        };

        if (cancelled) return;

        if (!projectBody.project) {
          throw new Error("The project response was incomplete.");
        }

        setProject(projectBody.project);

        if (outlineBody.outline) {
          const parsed = OutlineSchema.safeParse(outlineBody.outline);
          if (parsed.success) {
            setOutline(outlineBody.outline as OutlineWithMeta);
          }
        }

        if (Array.isArray(outlineBody.history)) {
          setHistory(outlineBody.history as HistoryEntry[]);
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

  const handleGenerateOutline = async () => {
    try {
      const response = await apiFetch(`/api/projects/${projectId}/outline`, {
        method: "POST",
        body: JSON.stringify({}),
      });

      const data = (await response.json()) as { outline?: unknown; history?: unknown[] };
      if (!data.outline) throw new Error("No outline returned.");

      const parsed = OutlineSchema.safeParse(data.outline);
      if (!parsed.success) throw new Error("Generated outline failed validation.");

      setOutline(data.outline as OutlineWithMeta);

      if (Array.isArray(data.history)) {
        setHistory(data.history as HistoryEntry[]);
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace("/signin");
        return;
      }
      console.error("Generate outline failed:", err);
    }
  };

  const handleRegenerateOutline = async () => {
    try {
      const response = await apiFetch(`/api/projects/${projectId}/outline`, {
        method: "PUT",
        body: JSON.stringify({ action: "regenerate" }),
      });

      const data = (await response.json()) as { outline?: unknown; history?: unknown[] };
      if (!data.outline) throw new Error("No outline returned.");

      const parsed = OutlineSchema.safeParse(data.outline);
      if (!parsed.success) throw new Error("Regenerated outline failed validation.");

      setOutline(data.outline as OutlineWithMeta);

      if (Array.isArray(data.history)) {
        setHistory(data.history as HistoryEntry[]);
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace("/signin");
        return;
      }
      console.error("Regenerate outline failed:", err);
    }
  };

  const handleLoadVersion = async (versionId: string) => {
    try {
      const response = await apiFetch(`/api/projects/${projectId}/outline`, {
        method: "PUT",
        body: JSON.stringify({ action: "load-version", versionId }),
      });

      const data = (await response.json()) as { outline?: unknown; history?: unknown[] };
      if (!data.outline) throw new Error("No outline returned.");

      const parsed = OutlineSchema.safeParse(data.outline);
      if (!parsed.success) throw new Error("Loaded outline failed validation.");

      setOutline(data.outline as OutlineWithMeta);

      // Switch to outline tab after loading version
      if (activeTab !== "outline") {
        handleTabChange("outline");
      }

      if (Array.isArray(data.history)) {
        setHistory(data.history as HistoryEntry[]);
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace("/signin");
        return;
      }
      console.error("Load version failed:", err);
    }
  };

  const handleApprove = () => {
    // The OutlineTab will call the API and update the outline state
    // We just need to sync the approved state
    if (outline) {
      setOutline({ ...outline, approved: true });
    }
  };

  const handleTabChange = (tab: CenterTab) => {
    setActiveTab(tab);
    const params = new URLSearchParams(searchParams);
    params.set("tab", tab);
    router.replace(`/projects/${projectId}?${params.toString()}`);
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
        {!leftCollapsed && (
          <aside
            className="lg:w-80 flex-shrink-0 border-r border-slate-200 bg-white transition-width duration-200"
            style={{ minWidth: "280px", maxWidth: "400px" }}
          >
            <SourcesPane
              projectId={projectId}
              project={project}
              onSourcesChange={setSources}
            />
            <PaneResizeHandle
              onDrag={(delta) => {
                // In a real implementation, this would adjust pane widths
                // For now, just toggle collapse if dragged far enough
                if (delta < -100) toggleLeft();
              }}
              vertical
            />
          </aside>
        )}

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
            {/* Tab bar for mobile */}
            <div className="lg:hidden border-b border-slate-200 bg-white px-4 py-2">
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
                  activeTab={activeTab}
                  onApprove={handleApprove}
                  onOutlineChange={setOutline}
                />
              )}
              {activeTab === "slides" && (
                <SlidesTab locked={!outlineApproved} />
              )}
            </div>
          </div>
        </section>

        {/* Right Pane - Studio & History */}
        {!rightCollapsed && (
          <aside
            className="lg:w-80 flex-shrink-0 border-l border-slate-200 bg-white transition-width duration-200"
            style={{ minWidth: "280px", maxWidth: "400px" }}
          >
            <PaneResizeHandle
              onDrag={(delta) => {
                if (delta > 100) toggleRight();
              }}
              vertical
            />
            <StudioPane
              projectId={projectId}
              outline={outline}
              onGenerateOutline={handleGenerateOutline}
              onRegenerateOutline={handleRegenerateOutline}
              onLoadVersion={handleLoadVersion}
              generating={false}
              loadingVersion={null}
              history={history}
            />
          </aside>
        )}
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