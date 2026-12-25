import type { ReactNode } from "react";
import type { ProjectSummary } from "@/lib/projects/types";
import { CENTER_TABS, type CenterTab } from "./workspace-data";

interface WorkspaceTabsProps {
  project: ProjectSummary | null;
  outlineSlideCount: number;
  deckSlideCount: number | null;
  outlineApproved: boolean;
  activeTab: CenterTab;
  onTabChange: (tab: CenterTab) => void;
  exportButton: ReactNode;
}

/** Project title, export action, and the Intake, Outline, and Slides tabs. */
export function WorkspaceTabs({
  project,
  outlineSlideCount,
  deckSlideCount,
  outlineApproved,
  activeTab,
  onTabChange,
  exportButton,
}: WorkspaceTabsProps) {
  return (
    <div className="border-b border-slate-200 bg-white">
      <div className="hidden items-center justify-between gap-4 px-5 pb-1 pt-3 lg:flex">
        <div className="min-w-0">
          <h1 className="truncate text-base font-semibold text-slate-900">
            {project?.title ?? "Project"}
          </h1>
          <p className="mt-0.5 truncate text-xs text-slate-500">
            {[
              project?.subject?.trim(),
              `${outlineSlideCount} outline slides`,
              deckSlideCount === null ? "No deck yet" : `${deckSlideCount} deck slides`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <span
            className={`rounded-full px-3 py-1 text-xs font-medium ${
              outlineApproved
                ? "bg-emerald-50 text-emerald-800"
                : "bg-slate-100 text-slate-700"
            }`}
          >
            {outlineApproved ? "Outline approved" : "Outline draft"}
          </span>
          {exportButton}
        </div>
      </div>

      <div
        className="flex items-center gap-1 overflow-x-auto px-3 pt-1 lg:px-4"
        role="tablist"
        aria-label="Workspace sections"
      >
        {CENTER_TABS.map((tab) => {
          const active = activeTab === tab.id;
          const disabled =
            tab.id === "slides" && !outlineApproved;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onTabChange(tab.id)}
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
                className={`flex h-5 w-5 items-center justify-center rounded-full text-xs ${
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
  );
}
