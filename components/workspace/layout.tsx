"use client";

import { useState, useEffect, useSyncExternalStore } from "react";

interface PaneState {
  leftCollapsed: boolean;
  rightCollapsed: boolean;
}

const STORAGE_KEY = "project-workspace-pane-state";
const DEFAULT_PANE_STATE: PaneState = {
  leftCollapsed: false,
  rightCollapsed: false,
};

// useSyncExternalStore gives us a hydration-safe "mounted" flag: the server
// snapshot is false, so the first client render can keep showing the loading
// state while the saved layout is read from localStorage.
const subscribeToMount = () => () => {};
const getClientMounted = () => true;
const getServerMounted = () => false;

function readStoredPaneState(): PaneState {
  if (typeof window === "undefined") return DEFAULT_PANE_STATE;

  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) return DEFAULT_PANE_STATE;
    const parsed = JSON.parse(saved) as Partial<PaneState>;
    return {
      leftCollapsed: parsed.leftCollapsed === true,
      rightCollapsed: parsed.rightCollapsed === true,
    };
  } catch {
    return DEFAULT_PANE_STATE;
  }
}

function persistPaneState(next: PaneState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors (private mode, quota, disabled storage).
  }
}

export function usePaneState() {
  const [state, setState] = useState<PaneState>(readStoredPaneState);
  const hydrated = useSyncExternalStore(
    subscribeToMount,
    getClientMounted,
    getServerMounted,
  );

  const update = (patch: Partial<PaneState>) => {
    setState((prev) => {
      const next = { ...prev, ...patch };
      persistPaneState(next);
      return next;
    });
  };

  const toggleLeft = () =>
    setState((prev) => {
      const next = { ...prev, leftCollapsed: !prev.leftCollapsed };
      persistPaneState(next);
      return next;
    });
  const toggleRight = () =>
    setState((prev) => {
      const next = { ...prev, rightCollapsed: !prev.rightCollapsed };
      persistPaneState(next);
      return next;
    });
  const setLeft = (collapsed: boolean) => update({ leftCollapsed: collapsed });
  const setRight = (collapsed: boolean) => update({ rightCollapsed: collapsed });

  return { ...state, hydrated, toggleLeft, toggleRight, setLeft, setRight };
}

export function PaneToggle({
  collapsed,
  onClick,
  children,
  "aria-label": ariaLabel,
}: {
  collapsed: boolean;
  onClick: () => void;
  children: React.ReactNode;
  "aria-label": string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      aria-pressed={!collapsed}
      className="fixed z-50 p-2 rounded-lg border border-slate-300 bg-white shadow-md hover:bg-slate-50 transition-colors lg:hidden"
      style={{ left: "1rem", top: "4.5rem" }}
    >
      {children}
    </button>
  );
}

export function PaneResizeHandle({
  onDrag,
  vertical = true,
}: {
  onDrag: (delta: number) => void;
  vertical?: boolean;
}) {
  const [dragging, setDragging] = useState(false);
  const [startX, setStartX] = useState(0);
  const [startY, setStartY] = useState(0);

  useEffect(() => {
    if (!dragging) return;

    const handleMove = (e: MouseEvent) => {
      const delta = vertical ? e.clientX - startX : e.clientY - startY;
      onDrag(delta);
    };

    const handleUp = () => setDragging(false);

    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
    return () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
    };
  }, [dragging, startX, startY, vertical, onDrag]);

  return (
    <div
      onMouseDown={(e) => {
        setDragging(true);
        setStartX(e.clientX);
        setStartY(e.clientY);
        e.preventDefault();
      }}
      className={`
        absolute z-10 w-1 bg-slate-200 hover:bg-slate-300 transition-colors cursor-col-resize
        ${vertical ? "h-full top-0" : "w-full left-0"}
      `}
      role="separator"
      aria-orientation={vertical ? "vertical" : "horizontal"}
      aria-label="Resize pane"
    >
      <div className="absolute inset-0 flex items-center justify-center">
        <div className="w-px h-8 bg-slate-300 rounded" />
      </div>
    </div>
  );
}

export function PaneCollapseButton({
  side,
  label,
  onCollapse,
}: {
  side: "left" | "right";
  label: string;
  onCollapse: () => void;
}) {
  const points = side === "left" ? "M15 19l-7-7 7-7" : "M9 5l7 7-7 7";

  return (
    <button
      type="button"
      onClick={onCollapse}
      title={`Collapse ${label} pane`}
      aria-label={`Collapse ${label} pane`}
      aria-expanded
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-300"
    >
      <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={points} />
      </svg>
    </button>
  );
}

/**
 * The 44px rail left behind when a side pane collapses. Both the chevron and
 * the vertical label expand the pane, and native title tooltips keep the
 * control discoverable without adding more decoration.
 */
export function CollapsedPaneStrip({
  side,
  title,
  onExpand,
}: {
  side: "left" | "right";
  title: string;
  onExpand: () => void;
}) {
  const isLeft = side === "left";
  const points = isLeft ? "M9 5l7 7-7 7" : "M15 19l-7-7 7-7";

  return (
    <div className="flex h-full w-11 flex-col items-center gap-3 bg-white py-3">
      <button
        type="button"
        onClick={onExpand}
        title={`Expand ${title} pane`}
        aria-label={`Expand ${title} pane`}
        aria-expanded={false}
        className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-300"
      >
        <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={points} />
        </svg>
      </button>
      <button
        type="button"
        onClick={onExpand}
        title={`Expand ${title} pane`}
        aria-label={`Expand ${title} pane`}
        className="flex min-h-0 flex-1 items-start justify-center rounded-md px-1 py-1 text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-300"
      >
        <span className="[writing-mode:vertical-rl] text-[11px] font-semibold uppercase tracking-[0.14em]">
          {title}
        </span>
      </button>
    </div>
  );
}

export function PaneHeader({
  title,
  icon,
  badge,
  action,
}: {
  title: string;
  icon?: React.ReactNode;
  badge?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200">
      <div className="flex items-center gap-2">
        {icon && <span className="text-slate-500">{icon}</span>}
        <h3 className="font-semibold text-slate-900 text-lg">{title}</h3>
        {badge && (
          <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
            {badge}
          </span>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}