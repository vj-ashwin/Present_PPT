"use client";

import type { ReactNode } from "react";
import type { ProjectSummary } from "@/lib/projects/types";

export type MobilePane = "sources" | "center" | "studio";

export const MOBILE_PANES: Array<{ id: MobilePane; label: string }> = [
  { id: "sources", label: "Sources" },
  { id: "center", label: "Workspace" },
  { id: "studio", label: "Studio" },
];

interface MobileWorkspaceHeaderProps {
  project: ProjectSummary | null;
  outlineApproved: boolean;
  exportButton: ReactNode;
  mobilePane: MobilePane;
  onPaneChange: (pane: MobilePane) => void;
  sourceCount: number;
}

/** Mobile shows one pane at a time instead of three squeezed columns. */
export function MobileWorkspaceHeader({
  project,
  outlineApproved,
  exportButton,
  mobilePane,
  onPaneChange,
  sourceCount,
}: MobileWorkspaceHeaderProps) {
  return (
    <div className="sticky top-0 z-20 border-b border-slate-200 bg-white lg:hidden">
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <h1 className="truncate text-sm font-semibold text-slate-900">
            {project?.title ?? "Project"}
          </h1>
          <p className="mt-0.5 truncate text-xs text-slate-500">
            {project?.subject?.trim() || "Lecture workspace"}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span
            className={`rounded-full px-3 py-1 text-xs font-medium ${
              outlineApproved
                ? "bg-emerald-50 text-emerald-800"
                : "bg-slate-100 text-slate-700"
            }`}
          >
            {outlineApproved ? "Approved" : "Draft"}
          </span>
          {exportButton}
        </div>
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
              onClick={() => onPaneChange(pane.id)}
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
  );
}
