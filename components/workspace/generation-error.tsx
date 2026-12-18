"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ApiClientError } from "@/lib/api/client";
import {
  ADD_API_KEY_CTA_LABEL,
  API_KEY_SETTINGS_HREF,
} from "@/config/limit-copy";

export interface WorkspaceError {
  message: string;
  code?: string;
  retryAfterSeconds?: number;
}

export function toWorkspaceError(
  error: unknown,
  fallback: string,
): WorkspaceError {
  if (error instanceof ApiClientError) {
    return {
      message: error.message || fallback,
      ...(error.code ? { code: error.code } : {}),
      ...(error.retryAfterSeconds
        ? { retryAfterSeconds: error.retryAfterSeconds }
        : {}),
    };
  }

  if (error instanceof Error && error.message.trim()) {
    return { message: error.message };
  }

  return { message: fallback };
}

export function messageError(message: string): WorkspaceError {
  return { message };
}

function RetryCountdown({ seconds }: { seconds: number }) {
  const [remaining, setRemaining] = useState(seconds);

  useEffect(() => {
    const target = Date.now() + seconds * 1000;
    const timer = window.setInterval(() => {
      const left = Math.max(0, Math.ceil((target - Date.now()) / 1000));
      setRemaining(left);
      if (left <= 0) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [seconds]);

  if (remaining <= 0) return null;

  return (
    <span className="text-xs opacity-80">
      Service may clear in about {remaining}s.
    </span>
  );
}

interface GenerationErrorAlertProps {
  error: WorkspaceError;
  onRetry?: () => void;
  retryDisabled?: boolean;
  onDismiss?: () => void;
  compact?: boolean;
  className?: string;
}

export function GenerationErrorAlert({
  error,
  onRetry,
  retryDisabled = false,
  onDismiss,
  compact = false,
  className = "",
}: GenerationErrorAlertProps) {
  const isBusy = error.code === "PROVIDERS_BUSY";
  const isInvalidKey = error.code === "INVALID_API_KEY";
  const isFreeLimitZero = error.code === "FREE_LIMIT_ZERO";
  const suppressRetry = isInvalidKey || isFreeLimitZero;
  const actionClass = compact ? "text-xs" : "text-sm";

  return (
    <div
      role="alert"
      className={`rounded-md border ${
        isFreeLimitZero
          ? "border-amber-300 bg-amber-50 text-amber-950"
          : "border-red-200 bg-red-50 text-red-800"
      } ${
        compact ? "px-3 py-2 text-xs" : "px-4 py-3 text-sm"
      } ${className}`}
    >
      <p>{error.message}</p>
      {isInvalidKey || isFreeLimitZero ? (
        <Link
          href={API_KEY_SETTINGS_HREF}
          className={`mt-2 inline-block font-semibold underline underline-offset-4 ${actionClass}`}
        >
          {isFreeLimitZero ? ADD_API_KEY_CTA_LABEL : "Open Settings"}
        </Link>
      ) : null}
      {(onRetry && !suppressRetry) || onDismiss ? (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          {onRetry && !suppressRetry ? (
            <button
              type="button"
              onClick={onRetry}
              disabled={retryDisabled}
              className={`font-medium underline underline-offset-4 disabled:cursor-not-allowed disabled:opacity-60 ${actionClass}`}
            >
              Try again
            </button>
          ) : null}
          {isBusy && error.retryAfterSeconds ? (
            <RetryCountdown seconds={error.retryAfterSeconds} />
          ) : null}
          {onDismiss ? (
            <button
              type="button"
              onClick={onDismiss}
              className={`font-medium underline underline-offset-4 ${actionClass}`}
            >
              Dismiss
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
