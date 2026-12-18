import { ProviderRequestError } from "@/lib/generation/provider-errors";

export const RETRY_MAX_DELAY_MS = 8_000;

export function computeRetryDelayMs(
  retryIndex: number,
  baseDelayMs: number,
  retryAfterSeconds: number | null,
): number {
  const base = Math.max(0, baseDelayMs);
  const exponential = Math.min(
    RETRY_MAX_DELAY_MS,
    base > 0 ? base * 2 ** retryIndex : 0,
  );
  const jitter =
    base > 0 ? Math.floor(Math.random() * Math.max(1, Math.floor(base * 0.25) + 1)) : 0;
  const computed = exponential + jitter;
  if (retryAfterSeconds && retryAfterSeconds > 0) {
    return Math.max(computed, retryAfterSeconds * 1000);
  }
  return computed;
}

export function sleep(milliseconds: number): Promise<void> {
  if (milliseconds <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, milliseconds);
    (timer as { unref?: () => void }).unref?.();
  });
}

export async function runAttemptWithTimeout<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  deadlineAt: number,
  externalSignal?: AbortSignal,
): Promise<T> {
  const remainingMs = Math.max(1, deadlineAt - Date.now());
  const effectiveTimeoutMs = Math.max(1, Math.min(timeoutMs, remainingMs));
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error("Provider request timed out."));
  }, effectiveTimeoutMs);
  (timer as { unref?: () => void }).unref?.();

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason ?? new Error("Provider request aborted."));
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const abortPromise = new Promise<never>((_, reject) => {
    const rejectForAbort = () => {
      if (timedOut || Date.now() >= deadlineAt) {
        reject(
          new ProviderRequestError(
            null,
            "TIMEOUT",
            `Provider request timed out after ${Math.max(1, Math.round(effectiveTimeoutMs / 1000))} seconds.`,
          ),
        );
      } else {
        reject(new ProviderRequestError(null, "ABORTED", "Provider request was aborted."));
      }
    };
    if (controller.signal.aborted) {
      rejectForAbort();
    } else {
      controller.signal.addEventListener("abort", rejectForAbort, { once: true });
    }
  });

  try {
    return await Promise.race([operation(controller.signal), abortPromise]);
  } catch (error) {
    if (error instanceof ProviderRequestError) throw error;
    if (controller.signal.aborted) {
      if (timedOut || Date.now() >= deadlineAt) {
        throw new ProviderRequestError(
          null,
          "TIMEOUT",
          `Provider request timed out after ${Math.max(1, Math.round(effectiveTimeoutMs / 1000))} seconds.`,
        );
      }
      throw new ProviderRequestError(null, "ABORTED", "Provider request was aborted.");
    }
    throw error;
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
}
