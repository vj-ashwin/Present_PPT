"use client";

import {
  useCallback,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/ui/loading-state";
import { SourcesPane } from "./sources-pane";
import {
  MobileWorkspaceHeader,
  type MobilePane,
} from "./workspace-mobile-header";
import { IntakeTab } from "./intake-tab";
import { OutlineTab } from "./outline-tab";
import { SlidesTab } from "./slides-tab";
import { StudioPane } from "./studio-pane";
import { usePaneState, PaneResizeHandle, CollapsedPaneStrip, useNarrowDesktop } from "./layout";
import { useWorkspaceData } from "./use-workspace-data";
import { useWorkspaceGeneration } from "./use-workspace-generation";
import { useWorkspaceTab } from "./use-workspace-tab";
import { WorkspaceTabs } from "./workspace-tabs";

export function WorkspacePage({ projectId }: { projectId: string }) {
  const { activeTab, handleTabChange } = useWorkspaceTab(projectId);
  const data = useWorkspaceData(projectId, activeTab);
  const {
    project,
    setProject,
    outline,
    deck,
    setDeck,
    error,
    quota,
    refreshQuota,
  } = data;
  const generation = useWorkspaceGeneration({
    projectId,
    data,
    activeTab,
    handleTabChange,
  });
  const [mobilePane, setMobilePane] = useState<MobilePane>("center");

  const {
    leftCollapsed,
    rightCollapsed,
    leftWidth,
    rightWidth,
    hydrated,
    rightForcedOpen,
    setRightForcedOpen,
    setLeft,
    setRight,
    setLeftWidth,
    setRightWidth,
  } = usePaneState();

  // Three open panes leave the editor too narrow on laptops, most of all on the
  // Slides tab. Studio then starts collapsed until it is opened by hand.
  const narrowDesktop = useNarrowDesktop(activeTab === "slides" ? 1599 : 1279);
  const rightClosed = rightCollapsed || (narrowDesktop && !rightForcedOpen);
  const expandRight = () => {
    setRightForcedOpen(true);
    setRight(false);
  };
  const collapseRight = () => {
    setRightForcedOpen(false);
    setRight(true);
  };

  const [exportApi, setExportApi] = useState<{
    run: () => void;
    exporting: boolean;
  } | null>(null);

  const leftWidthStart = useRef(leftWidth);
  const rightWidthStart = useRef(rightWidth);

  const handleIntakeSaved = useCallback(() => {
    // IntakeTab owns its saved confirmation; the workspace only needs to
    // keep the callback stable so its load effect does not re-run.
  }, []);

  const handleGapsChange = useCallback(() => {
    // Gap questions are rendered inside IntakeTab. Keep the callback stable.
  }, []);

  const outlineApproved = outline?.approved === true;

  if (data.loading) {
    return (
      <div className="mx-auto max-w-full px-6 py-8">
        <LoadingState label="Loading workspace…" />
      </div>
    );
  }

  if (!hydrated) {
    return (
      <div className="mx-auto max-w-full px-6 py-8">
        <LoadingState label="Restoring layout…" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="mx-auto max-w-full px-6 py-8">
        <div
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          {error}
          <button
            type="button"
            onClick={data.retryLoad}
            className="mt-3 block font-medium underline underline-offset-4"
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  // The single Export action for the whole project. Feedback shows in the
  // Slides step, so switch there first when exporting from another tab.
  const exportButton = (
    <Button
      size="sm"
      variant="primary"
      loading={exportApi?.exporting ?? false}
      disabled={!deck || deck.slides.length === 0 || !exportApi}
      onClick={() => {
        if (activeTab !== "slides") handleTabChange("slides");
        exportApi?.run();
      }}
    >
      Export PPTX
    </Button>
  );

  return (
    <div className="flex h-[calc(100dvh-3.5rem)] flex-col overflow-hidden">
      <MobileWorkspaceHeader
        project={project}
        outlineApproved={outlineApproved}
        exportButton={exportButton}
        mobilePane={mobilePane}
        onPaneChange={setMobilePane}
        sourceCount={data.sourceCount}
      />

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
              onSourcesChange={data.handleSourcesChange}
              quota={quota}
              onQuotaRefresh={refreshQuota}
            />
          </div>
          {!leftCollapsed && (
            <PaneResizeHandle
              side="right"
              label="Resize Sources pane"
              value={leftWidth}
              onDragStart={() => {
                leftWidthStart.current = leftWidth;
              }}
              onDrag={(delta) => setLeftWidth(leftWidthStart.current + delta)}
            />
          )}
        </aside>

        {/* Center Pane - Workspace Tabs */}
        <section
          className={`min-w-0 flex-1 flex-col overflow-hidden lg:flex lg:min-w-[28rem] ${
            mobilePane === "center" ? "flex" : "hidden"
          }`}
        >
          <WorkspaceTabs
            project={project}
            outlineSlideCount={outline?.slides.length ?? 0}
            deckSlideCount={deck ? deck.slides.length : null}
            outlineApproved={outlineApproved}
            activeTab={activeTab}
            onTabChange={handleTabChange}
            exportButton={exportButton}
          />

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
                sourceNames={data.sourceNames}
                outline={outline}
                onApprove={data.handleApprove}
                onOutlineChange={data.setOutline}
                onHistoryChange={data.setHistory}
                quota={quota}
                onQuotaRefresh={refreshQuota}
              />
            )}
            <div
              className={`h-full min-h-0 ${
                activeTab === "slides" ? "" : "hidden"
              }`}
            >
              <SlidesTab
                onGoToOutline={() => handleTabChange("outline")}
                onGenerateSlides={() => void generation.handleGenerateSlides()}
                onExportApi={setExportApi}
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
                      ? {
                          ...prev,
                          slideThemeId: themeId,
                          customSlideTheme: customTheme,
                        }
                      : prev,
                  );
                }}
                slideGeneration={
                  generation.activeGeneration === "generate-slides"
                    ? generation.slideProgress
                    : null
                }
                progressNow={generation.now}
                quota={quota}
                onQuotaRefresh={refreshQuota}
                onReloadDeck={data.handleReloadDeck}
              />
            </div>
          </div>
        </section>

        {/* Right Pane - Studio & History */}
        <aside
          style={{ "--pane-width": `${rightWidth}px` } as CSSProperties}
          className={`relative h-full w-full flex-col overflow-hidden bg-white transition-[width] duration-200 ease-out lg:flex lg:shrink-0 lg:border-l lg:border-slate-200 ${
            mobilePane === "studio" ? "flex" : "hidden"
          } ${rightClosed ? "lg:w-11" : "lg:w-[var(--pane-width)]"}`}
        >
          {rightClosed && (
            <div className="hidden h-full w-11 lg:flex">
              <CollapsedPaneStrip
                side="right"
                title="Studio"
                onExpand={expandRight}
              />
            </div>
          )}
          <div
            className={`min-h-0 flex-1 flex-col ${
              rightClosed ? "lg:hidden" : "flex"
            }`}
          >
            <StudioPane
              projectId={projectId}
              outline={outline}
              deck={deck}
              deckHistory={data.deckHistory}
              onGenerateOutline={generation.handleGenerateOutline}
              onRegenerateOutline={generation.handleRegenerateOutline}
              onLoadOutlineVersion={generation.handleLoadVersion}
              onGenerateSlides={generation.handleGenerateSlides}
              onLoadDeckVersion={generation.handleLoadDeckVersion}
              activeGeneration={generation.activeGeneration}
              slideProgress={generation.slideProgress}
              now={generation.now}
              loadingVersion={generation.loadingVersion}
              loadingDeckVersion={generation.loadingDeckVersion}
              error={generation.studioError}
              onRetry={
                generation.canRetry ? generation.handleStudioRetry : undefined
              }
              onDismissError={generation.dismissStudioError}
              onCollapse={collapseRight}
              quota={quota}
              history={data.history}
            />
          </div>
          {!rightClosed && (
            <PaneResizeHandle
              side="left"
              label="Resize Studio pane"
              value={rightWidth}
              onDragStart={() => {
                rightWidthStart.current = rightWidth;
              }}
              onDrag={(delta) => setRightWidth(rightWidthStart.current - delta)}
            />
          )}
        </aside>
      </div>
    </div>
  );
}
