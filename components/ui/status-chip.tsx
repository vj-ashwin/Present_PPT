import type { ReactNode } from "react";

export type StatusTone = "success" | "warning" | "error" | "neutral" | "info";

const TONE_CLASSES: Record<StatusTone, string> = {
  success: "text-[var(--theme-success-text)]",
  warning: "text-[var(--theme-warning-text)]",
  error: "text-[var(--theme-danger-text)]",
  info: "text-[var(--theme-info-text)]",
  neutral: "text-slate-600",
};

/** Compact status text (Saved, Unsaved, Autosave failed) that works in both modes. */
export function StatusChip({
  tone,
  children,
}: {
  tone: StatusTone;
  children: ReactNode;
}) {
  return (
    <span role="status" className={`text-xs font-medium ${TONE_CLASSES[tone]}`}>
      {children}
    </span>
  );
}
