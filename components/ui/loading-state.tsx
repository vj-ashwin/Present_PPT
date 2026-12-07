import { Spinner } from "./spinner";

export interface LoadingStateProps {
  label: string;
  className?: string;
}

/**
 * Shared centered loading state for route and data-fetch boundaries.
 */
export function LoadingState({ label, className = "" }: LoadingStateProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex flex-col items-center gap-3 ${className}`.trim()}
    >
      <Spinner className="h-6 w-6 text-slate-400" />
      <p className="text-sm text-slate-500">{label}</p>
    </div>
  );
}
