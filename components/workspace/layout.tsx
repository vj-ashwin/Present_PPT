"use client";

import { useState, useEffect, useRef } from "react";
import { Spinner } from "@/components/ui/spinner";

interface PaneState {
  leftCollapsed: boolean;
  rightCollapsed: boolean;
}

const STORAGE_KEY = "project-workspace-pane-state";

export function usePaneState() {
  const [state, setState] = useState<PaneState>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        return JSON.parse(saved);
      }
    } catch {
      // Ignore parsing errors
    }
    return { leftCollapsed: false, rightCollapsed: false };
  });
  const [hydrated, setHydrated] = useState(false);

  // Use a ref to track if we've already set hydrated to avoid double-render
  const hydratedRef = useRef(false);

  useEffect(() => {
    if (!hydratedRef.current) {
      hydratedRef.current = true;
      setHydrated(true);
    }
  }, []);

  const persist = (next: PaneState) => {
    setState(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore
    }
  };

  const toggleLeft = () => persist({ ...state, leftCollapsed: !state.leftCollapsed });
  const toggleRight = () => persist({ ...state, rightCollapsed: !state.rightCollapsed });
  const setLeft = (collapsed: boolean) => persist({ ...state, leftCollapsed: collapsed });
  const setRight = (collapsed: boolean) => persist({ ...state, rightCollapsed: collapsed });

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