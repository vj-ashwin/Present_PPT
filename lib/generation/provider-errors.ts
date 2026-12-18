import type { GenerationProviderName } from "@/lib/generation/models";
import type { ClassifiedProviderError } from "@/lib/generation/provider-types";

export const DEFAULT_RETRY_AFTER_SECONDS = 60;

export class ProviderRequestError extends Error {
  constructor(
    readonly status: number | null,
    readonly code: string,
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "ProviderRequestError";
  }
}

function coerceHttpStatus(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value)) {
    return value >= 100 && value <= 599 ? value : null;
  }
  if (typeof value === "string" && /^\d{3}$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return parsed >= 100 && parsed <= 599 ? parsed : null;
  }
  return null;
}

function extractStatus(error: unknown): number | null {
  if (error && typeof error === "object") {
    const record = error as {
      status?: unknown;
      statusCode?: unknown;
      response?: { status?: unknown };
    };
    const direct =
      coerceHttpStatus(record.status) ??
      coerceHttpStatus(record.statusCode) ??
      coerceHttpStatus(record.response?.status);
    if (direct !== null) return direct;
  }

  const message = error instanceof Error ? error.message : String(error ?? "");
  const patterns = [
    /"code"\s*:\s*(\d{3})/i,
    /"status"\s*:\s*(\d{3})/i,
    /\bHTTP\s+(\d{3})\b/i,
    /\bstatus(?:\s+code)?\s*[:=]?\s*(\d{3})\b/i,
    /\b(4\d{2}|5\d{2})\b/,
  ];
  for (const pattern of patterns) {
    const match = message.match(pattern);
    if (match) {
      const status = coerceHttpStatus(match[1]);
      if (status !== null) return status;
    }
  }
  return null;
}

function extractCode(error: unknown, status: number | null): string {
  if (error && typeof error === "object" && "code" in error) {
    const raw = (error as { code?: unknown }).code;
    if (typeof raw === "string" && raw.trim() && !/^\d{3}$/.test(raw.trim())) {
      return raw.trim();
    }
  }

  const message = error instanceof Error ? error.message : String(error ?? "");
  const statusWord = message.match(/"status"\s*:\s*"([A-Z0-9_]+)"/i);
  if (statusWord?.[1]) return statusWord[1];
  if (status !== null) return `HTTP_${status}`;
  if (error && typeof error === "object" && "name" in error) {
    const name = (error as { name?: unknown }).name;
    if (typeof name === "string" && name && name !== "Error") {
      return name.toUpperCase();
    }
  }
  return "UNKNOWN";
}

export function parseRetryAfterValue(value: string | null | undefined): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : null;
  }
  const date = Date.parse(trimmed);
  if (Number.isFinite(date)) {
    const seconds = Math.ceil((date - Date.now()) / 1000);
    return seconds > 0 ? seconds : 1;
  }
  return null;
}

function extractRetryAfterSeconds(error: unknown): number | null {
  if (error && typeof error === "object") {
    const record = error as {
      retryAfterSeconds?: unknown;
      headers?: { get?: (name: string) => string | null; [key: string]: unknown };
    };
    if (typeof record.retryAfterSeconds === "number" && record.retryAfterSeconds > 0) {
      return Math.ceil(record.retryAfterSeconds);
    }
    const headers = record.headers;
    if (headers) {
      if (typeof headers.get === "function") {
        const parsed = parseRetryAfterValue(headers.get("retry-after"));
        if (parsed !== null) return parsed;
      } else if (typeof headers["retry-after"] === "string") {
        const parsed = parseRetryAfterValue(headers["retry-after"]);
        if (parsed !== null) return parsed;
      }
    }
  }

  const message = error instanceof Error ? error.message : String(error ?? "");
  const retryDelay = message.match(/"retryDelay"\s*:\s*"([\d.]+)s"/i);
  if (retryDelay?.[1]) {
    const seconds = Number(retryDelay[1]);
    if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds);
  }
  const retryAfter = message.match(/retry[- ]after\s*[:=]\s*(\d+)/i);
  if (retryAfter?.[1]) {
    const seconds = Number(retryAfter[1]);
    if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds);
  }
  return null;
}

function isTimeoutOrNetworkError(error: unknown, message: string): boolean {
  if (error && typeof error === "object") {
    const name = (error as { name?: unknown }).name;
    const code = (error as { code?: unknown }).code;
    if (
      name === "TimeoutError" ||
      name === "AbortError" ||
      code === "ETIMEDOUT" ||
      code === "ECONNRESET" ||
      code === "ECONNREFUSED" ||
      code === "ENOTFOUND" ||
      code === "UND_ERR_CONNECT_TIMEOUT"
    ) {
      return true;
    }
  }

  const lower = message.toLowerCase();
  return (
    lower.includes("timed out") ||
    lower.includes("timeout") ||
    lower.includes("fetch failed") ||
    lower.includes("network") ||
    lower.includes("econnreset") ||
    lower.includes("econnrefused") ||
    lower.includes("enotfound") ||
    lower.includes("socket hang up") ||
    lower.includes("aborted")
  );
}

function isOutputFailure(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("empty response") ||
    lower.includes("truncated before") ||
    lower.includes("non-json") ||
    lower.includes("invalid json") ||
    lower.includes("empty embedding")
  );
}

/**
 * Single classification helper shared by the retry loop, logging, and tests.
 */
export function classifyProviderError(
  error: unknown,
  provider: GenerationProviderName,
): ClassifiedProviderError {
  const status = extractStatus(error);
  const code = extractCode(error, status);
  const message = error instanceof Error ? error.message : String(error ?? "");
  const retryAfterSeconds = extractRetryAfterSeconds(error);
  const base = {
    status,
    code,
    message,
    retryAfterSeconds,
  };

  if (status === 404) {
    return { ...base, kind: "model-missing" };
  }

  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return { ...base, kind: "retryable" };
  }

  if (
    /api[_ ]key (?:not valid|invalid|expired)|invalid api[_ ]key|api_key_invalid/i.test(
      message,
    )
  ) {
    return { ...base, kind: "invalid-key" };
  }

  if (
    status === 400 &&
    provider === "nvidia" &&
    /degraded|cannot be invoked/i.test(message)
  ) {
    return { ...base, kind: "retryable" };
  }

  if (status === 401 || status === 403) {
    return { ...base, kind: "invalid-key" };
  }

  if (status !== null) {
    return { ...base, kind: "fatal" };
  }

  if (isTimeoutOrNetworkError(error, message) || isOutputFailure(message)) {
    return { ...base, kind: "retryable" };
  }

  // Unexpected transport errors without an HTTP status are treated as
  // transient; they still stop after two retries per model.
  return { ...base, kind: "retryable" };
}
