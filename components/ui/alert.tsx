import type { ReactNode } from "react";

export type AlertTone = "error" | "success" | "warning" | "info";

const TONE_STYLES: Record<AlertTone, { box: string; role: "alert" | "status" }> = {
  error: {
    box: "border-[var(--theme-danger-border)] bg-[var(--theme-danger-bg)] text-[var(--theme-danger-text)]",
    role: "alert",
  },
  warning: {
    box: "border-[var(--theme-warning-border)] bg-[var(--theme-warning-bg)] text-[var(--theme-warning-text)]",
    role: "status",
  },
  success: {
    box: "border-[var(--theme-success-border)] bg-[var(--theme-success-bg)] text-[var(--theme-success-text)]",
    role: "status",
  },
  info: {
    box: "border-[var(--theme-info-border)] bg-[var(--theme-info-bg)] text-[var(--theme-info-text)]",
    role: "status",
  },
};

export interface AlertProps {
  tone?: AlertTone;
  children: ReactNode;
  /** Renders a Dismiss button in the same place for every alert. */
  onDismiss?: () => void;
  /** An optional action (for example Retry) rendered beside Dismiss. */
  action?: ReactNode;
  className?: string;
}

/** One alert for errors, notices, warnings and success across the app. */
export function Alert({
  tone = "info",
  children,
  onDismiss,
  action,
  className = "",
}: AlertProps) {
  const style = TONE_STYLES[tone];
  return (
    <div
      role={style.role}
      className={`flex flex-wrap items-start justify-between gap-x-4 gap-y-2 rounded-md border px-3 py-2 text-sm ${style.box} ${className}`}
    >
      <div className="min-w-0 flex-1 break-words">{children}</div>
      {action || onDismiss ? (
        <div className="flex shrink-0 items-center gap-3">
          {action}
          {onDismiss ? (
            <button
              type="button"
              onClick={onDismiss}
              className="font-medium underline underline-offset-4"
            >
              Dismiss
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
