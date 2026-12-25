"use client";

import {
  useCallback,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

interface PaneState {
  leftCollapsed: boolean;
  rightCollapsed: boolean;
  leftWidth: number;
  rightWidth: number;
  /** The user opened Studio on a screen where it starts collapsed. */
  rightForcedOpen: boolean;
}

const STORAGE_KEY = "project-workspace-pane-state";
const MIN_PANE_WIDTH = 264;
const MAX_PANE_WIDTH = 520;
const DEFAULT_PANE_STATE: PaneState = {
  leftCollapsed: false,
  rightCollapsed: false,
  leftWidth: 320,
  rightWidth: 320,
  rightForcedOpen: false,
};

function clampPaneWidth(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(MAX_PANE_WIDTH, Math.max(MIN_PANE_WIDTH, Math.round(value)));
}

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
      rightForcedOpen: parsed.rightForcedOpen === true,
      leftWidth: clampPaneWidth(parsed.leftWidth, DEFAULT_PANE_STATE.leftWidth),
      rightWidth: clampPaneWidth(
        parsed.rightWidth,
        DEFAULT_PANE_STATE.rightWidth,
      ),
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
  const setRightForcedOpen = (open: boolean) =>
    update({ rightForcedOpen: open });
  const setLeftWidth = (width: number) =>
    setState((prev) => {
      const next = {
        ...prev,
        leftWidth: clampPaneWidth(width, prev.leftWidth),
      };
      persistPaneState(next);
      return next;
    });
  const setRightWidth = (width: number) =>
    setState((prev) => {
      const next = {
        ...prev,
        rightWidth: clampPaneWidth(width, prev.rightWidth),
      };
      persistPaneState(next);
      return next;
    });

  return {
    ...state,
    hydrated,
    toggleLeft,
    toggleRight,
    setLeft,
    setRight,
    setRightForcedOpen,
    setLeftWidth,
    setRightWidth,
  };
}

/**
 * A real splitter: drags resize the pane within the allowed range, and the
 * arrow keys nudge it for keyboard users. It is desktop-only because compact
 * layouts switch panes instead of showing several at once.
 */
export const PANE_WIDTH_RANGE = { min: MIN_PANE_WIDTH, max: MAX_PANE_WIDTH } as const;

/** True up to the given window width, where three open panes do not fit well. */
export function useNarrowDesktop(maxWidth: number): boolean {
  const query = `(max-width: ${maxWidth}px)`;
  const subscribe = useCallback(
    (notify: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", notify);
      return () => list.removeEventListener("change", notify);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}

export function PaneResizeHandle({
  onDrag,
  onDragStart,
  side = "right",
  vertical = true,
  label = "Resize pane",
  value,
}: {
  onDrag: (delta: number) => void;
  onDragStart?: () => void;
  side?: "left" | "right";
  vertical?: boolean;
  label?: string;
  /** Current pane width in px, exposed to assistive technology. */
  value?: number;
}) {
  const startRef = useRef<number | null>(null);
  const endDrag = () => {
    startRef.current = null;
  };

  return (
    <div
      // Capturing the pointer keeps the drag alive outside the handle and works
      // the same for mouse, touch and pen.
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        startRef.current = vertical ? e.clientX : e.clientY;
        onDragStart?.();
      }}
      onPointerMove={(e) => {
        if (startRef.current === null) return;
        onDrag((vertical ? e.clientX : e.clientY) - startRef.current);
      }}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={(e) => {
        if (!vertical) return;
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        onDragStart?.();
        onDrag(e.key === "ArrowRight" ? 16 : -16);
      }}
      className={`absolute top-0 z-20 hidden h-full w-4 cursor-col-resize touch-none bg-transparent transition-colors hover:bg-blue-200/60 focus:outline-none focus-visible:bg-blue-400 lg:block ${
        side === "right" ? "right-0" : "left-0"
      }`}
      role="separator"
      aria-orientation={vertical ? "vertical" : "horizontal"}
      aria-label={label}
      aria-valuemin={MIN_PANE_WIDTH}
      aria-valuemax={MAX_PANE_WIDTH}
      aria-valuenow={value}
      title="Drag or use the arrow keys to resize"
      tabIndex={0}
    >
      <div
        className={`pointer-events-none absolute inset-y-0 w-px bg-slate-200 ${
          side === "right" ? "right-0" : "left-0"
        }`}
      />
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
      className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-300 lg:inline-flex"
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
    <div className="flex h-full w-11 bg-white py-3">
      <button
        type="button"
        onClick={onExpand}
        title={`Expand ${title} pane`}
        aria-label={`Expand ${title} pane`}
        aria-expanded={false}
        className="flex w-full flex-col items-center gap-3 rounded-md text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-300"
      >
        <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200">
          <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={points} />
          </svg>
        </span>
        <span className="px-1 [writing-mode:vertical-rl] text-xs font-semibold">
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
  icon?: ReactNode;
  badge?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
      <div className="flex items-center gap-2">
        {icon && <span className="text-slate-500">{icon}</span>}
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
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
