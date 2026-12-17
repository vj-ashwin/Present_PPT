import "server-only";

import { GoogleGenAI } from "@google/genai";
import { loadByokKeys } from "@/lib/auth/byok";
import {
  DEFAULT_GENERATION_BUDGET_MS,
  MIN_GENERATION_ATTEMPT_BUDGET_MS,
} from "@/lib/generation/deadline";
import {
  InvalidProviderKeyError,
  PROVIDERS_BUSY_CODE,
  PROVIDERS_BUSY_MESSAGE,
  ProvidersUnavailableError,
  isInvalidProviderKeyError,
  isProvidersUnavailableError,
  isTypedProviderError,
} from "@/lib/generation/errors";
import {
  DEFAULT_GEMINI_MODEL,
  DEFAULT_GENERATION_MODELS,
  DEFAULT_NVIDIA_MODEL,
  getGenerationConfig,
  getGenerationModels,
  getNvidiaBaseUrl,
  type GenerationConfig,
  type GenerationModelConfig,
  type GenerationProviderName,
} from "@/lib/generation/models";

export {
  InvalidProviderKeyError,
  PROVIDERS_BUSY_CODE,
  PROVIDERS_BUSY_MESSAGE,
  ProvidersUnavailableError,
  isInvalidProviderKeyError,
  isProvidersUnavailableError,
  isTypedProviderError,
};
export {
  DEFAULT_GEMINI_MODEL,
  DEFAULT_GENERATION_MODELS,
  DEFAULT_NVIDIA_MODEL,
  getGenerationConfig,
  getGenerationModels,
  getNvidiaBaseUrl,
};
export type {
  GenerationConfig,
  GenerationModelConfig,
  GenerationProviderName,
};

export interface GenerationRequest {
  prompt: string;
  systemInstruction?: string;
  temperature?: number;
  maxOutputTokens?: number;
  json?: boolean;
}

export interface GenerationResult {
  text: string;
  provider: GenerationProviderName;
  model: string;
  fallbackReason?: string;
}

export interface JsonGenerationResult extends GenerationResult {
  data: unknown;
}

export interface TextGenerationProvider {
  readonly name: GenerationProviderName;
  readonly model: string;
  generate(request: GenerationRequest, signal?: AbortSignal): Promise<string>;
}

export interface GenerationCallOptions {
  uid?: string;
  /** Absolute epoch milliseconds by which the whole generation call must stop. */
  deadlineAt?: number;
  requestId?: string;
  signal?: AbortSignal;
  /** Test hook: overrides the base exponential backoff delay. */
  retryBaseDelayMs?: number;
}

export type ProviderFailureKind =
  | "retryable"
  | "model-missing"
  | "invalid-key"
  | "fatal";

export interface ClassifiedProviderError {
  kind: ProviderFailureKind;
  status: number | null;
  code: string;
  message: string;
  retryAfterSeconds: number | null;
}

const DEFAULT_MAX_OUTPUT_TOKENS = 4096;
const GEMINI_ATTEMPT_TIMEOUT_MS = 12_000;
const NVIDIA_ATTEMPT_TIMEOUT_MS = 20_000;
const MAX_RETRIES_PER_MODEL = 2;
const RETRY_BASE_DELAY_MS = 500;
const RETRY_MAX_DELAY_MS = 8_000;
const DEFAULT_RETRY_AFTER_SECONDS = 60;

let geminiClient: GoogleGenAI | undefined;
let geminiClientApiKey: string | undefined;

class ProviderRequestError extends Error {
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

interface NvidiaMessage {
  role: "system" | "user";
  content: string;
}

interface NvidiaChatResponse {
  choices?: {
    finish_reason?: string;
    message?: {
      content?: string | null;
      reasoning_content?: string | null;
    };
  }[];
  error?: { message?: string; code?: string | number };
  detail?: string;
}

function readEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  if (!value) return undefined;
  return value.replace(/^["']|["']$/g, "");
}

function providerLabel(provider: GenerationProviderName): string {
  return provider === "gemini" ? "Gemini" : "NVIDIA NIM";
}

function normalizeCallOptions(
  value: string | GenerationCallOptions | undefined,
): GenerationCallOptions {
  if (typeof value === "string") return { uid: value };
  return value ?? {};
}

function getGeminiClient(apiKey: string): GoogleGenAI {
  if (!geminiClient || geminiClientApiKey !== apiKey) {
    geminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        timeout: GEMINI_ATTEMPT_TIMEOUT_MS,
        // Our provider loop owns retries and the deadline; disable the SDK's
        // built-in five-attempt retry so it cannot double-retry or overshoot.
        retryOptions: { attempts: 1 },
      },
    });
    geminiClientApiKey = apiKey;
  }
  return geminiClient;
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

function parseRetryAfterValue(value: string | null | undefined): number | null {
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

function computeRetryDelayMs(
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

function sleep(milliseconds: number): Promise<void> {
  if (milliseconds <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, milliseconds);
    (timer as { unref?: () => void }).unref?.();
  });
}

async function runAttemptWithTimeout<T>(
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

class GeminiProvider implements TextGenerationProvider {
  readonly name = "gemini" as const;

  constructor(
    private readonly apiKey: string,
    readonly model: string,
  ) {}

  async generate(request: GenerationRequest, signal?: AbortSignal): Promise<string> {
    const ai = getGeminiClient(this.apiKey);
    const response = await ai.models.generateContent({
      model: this.model,
      contents: request.prompt,
      config: {
        ...(request.systemInstruction
          ? { systemInstruction: request.systemInstruction }
          : {}),
        temperature: request.temperature ?? 0.2,
        maxOutputTokens: request.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
        responseMimeType: request.json ? "application/json" : "text/plain",
        ...(signal ? { abortSignal: signal } : {}),
      },
    });

    const text = response.text?.trim();
    if (!text) {
      throw new ProviderRequestError(
        null,
        "EMPTY_RESPONSE",
        "Gemini returned an empty response.",
      );
    }

    return text;
  }
}

class NvidiaProvider implements TextGenerationProvider {
  readonly name = "nvidia" as const;

  constructor(
    private readonly apiKey: string,
    readonly model: string,
    private readonly baseUrl: string,
  ) {}

  async generate(request: GenerationRequest, signal?: AbortSignal): Promise<string> {
    const messages: NvidiaMessage[] = [];

    if (request.systemInstruction) {
      messages.push({ role: "system", content: request.systemInstruction });
    }
    messages.push({ role: "user", content: request.prompt });

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: this.model,
          messages,
          temperature: request.temperature ?? 0.2,
          max_tokens: request.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
          stream: false,
          ...(request.json ? { response_format: { type: "json_object" } } : {}),
        }),
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      const message =
        error instanceof Error && error.name === "TimeoutError"
          ? "NVIDIA request timed out."
          : error instanceof Error
            ? error.message
            : "Network request failed.";
      throw new ProviderRequestError(null, "NETWORK", message);
    }

    let raw: string;
    try {
      raw = await response.text();
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new ProviderRequestError(
        null,
        "NETWORK",
        error instanceof Error ? error.message : "Could not read NVIDIA response.",
      );
    }

    if (!response.ok) {
      let detail = raw.slice(0, 400);
      try {
        const parsed = JSON.parse(raw) as NvidiaChatResponse;
        detail = parsed.error?.message ?? parsed.detail ?? detail;
      } catch {
        // The raw body is already a useful, truncated error message.
      }
      const retryAfter =
        parseRetryAfterValue(response.headers.get("retry-after")) ?? undefined;
      throw new ProviderRequestError(
        response.status,
        `HTTP_${response.status}`,
        detail || `NVIDIA returned HTTP ${response.status}.`,
        retryAfter,
      );
    }

    let data: NvidiaChatResponse;
    try {
      data = JSON.parse(raw) as NvidiaChatResponse;
    } catch {
      throw new ProviderRequestError(
        null,
        "INVALID_RESPONSE",
        "NVIDIA returned a non-JSON HTTP response.",
      );
    }

    const choice = data.choices?.[0];
    const content =
      typeof choice?.message?.content === "string"
        ? choice.message.content.trim()
        : "";
    const reasoning =
      typeof choice?.message?.reasoning_content === "string"
        ? choice.message.reasoning_content.trim()
        : "";
    const text = content || reasoning;

    if (!text) {
      if (choice?.finish_reason === "length") {
        throw new ProviderRequestError(
          null,
          "TRUNCATED_RESPONSE",
          "NVIDIA response was truncated before it produced an answer.",
        );
      }
      throw new ProviderRequestError(
        null,
        "EMPTY_RESPONSE",
        "NVIDIA returned an empty response.",
      );
    }

    return text;
  }
}

interface ModelCandidate extends GenerationModelConfig {
  apiKey: string;
  ownKey: boolean;
}

interface ResolvedCandidates {
  candidates: ModelCandidate[];
  byokActive: boolean;
  config: GenerationConfig;
}

async function resolveModelCandidates(uid?: string): Promise<ResolvedCandidates> {
  const config = getGenerationConfig();
  const byok = uid ? await loadByokKeys(uid) : {};
  const byokActive = Boolean(byok.geminiApiKey || byok.nvidiaApiKey);
  const serverGeminiKey = readEnv("GEMINI_API_KEY");
  const serverNvidiaKey = readEnv("NVIDIA_API_KEY");
  const candidates: ModelCandidate[] = [];

  for (const entry of config.models) {
    if (entry.provider === "gemini") {
      const apiKey = byokActive ? byok.geminiApiKey : serverGeminiKey;
      if (apiKey) {
        candidates.push({ ...entry, apiKey, ownKey: byokActive });
      }
    } else {
      const apiKey = byokActive ? byok.nvidiaApiKey : serverNvidiaKey;
      if (apiKey) {
        candidates.push({ ...entry, apiKey, ownKey: byokActive });
      }
    }
  }

  if (candidates.length === 0) {
    if (byokActive) {
      throw new Error(
        "Your saved API keys do not include a key for the configured generation provider. Update your keys in Settings.",
      );
    }
    throw new Error(
      "No text-generation provider is configured. Set GEMINI_API_KEY or NVIDIA_API_KEY on the server.",
    );
  }

  return { candidates, byokActive, config };
}

function logProviderFailure(entry: {
  provider: GenerationProviderName;
  model: string;
  status: number | null;
  errorCode: string;
  attempt: number;
  requestId?: string;
  kind: ProviderFailureKind;
}): void {
  console.warn(
    JSON.stringify({
      event: "generation_provider_failure",
      provider: entry.provider,
      model: entry.model,
      status: entry.status,
      errorCode: entry.errorCode,
      attempt: entry.attempt,
      requestId: entry.requestId ?? null,
      kind: entry.kind,
    }),
  );
}

function providerLabelFromCandidate(candidate: ModelCandidate): string {
  return providerLabel(candidate.provider);
}

/**
 * Walks the ordered model chain with up to two retries per model, honoring a
 * shared deadline and Retry-After. BYOK users only ever use their own keys and
 * never fall back to server keys or a provider they did not supply.
 */
export async function generateWithFallback(
  request: GenerationRequest,
  uidOrOptions?: string | GenerationCallOptions,
): Promise<GenerationResult> {
  const options = normalizeCallOptions(uidOrOptions);
  const { candidates, config } = await resolveModelCandidates(options.uid);
  const deadlineAt =
    options.deadlineAt ?? Date.now() + DEFAULT_GENERATION_BUDGET_MS;
  const baseDelayMs = Math.max(
    0,
    options.retryBaseDelayMs ?? RETRY_BASE_DELAY_MS,
  );
  const failures: string[] = [];
  let anyRetryableFailure = false;
  let attemptedAny = false;
  let firstFailure: string | undefined;
  let maxRetryAfterSeconds = 0;

  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    if (!candidate) continue;

    const loopNow = Date.now();
    const globalRemaining = deadlineAt - loopNow;
    if (globalRemaining <= 0) break;
    if (attemptedAny && globalRemaining < MIN_GENERATION_ATTEMPT_BUDGET_MS) {
      break;
    }

    const remainingModels = candidates.length - index;
    const modelBudgetMs = Math.max(1, Math.floor(globalRemaining / remainingModels));
    const modelDeadlineAt = Math.min(deadlineAt, loopNow + modelBudgetMs);

    for (
      let attemptIndex = 0;
      attemptIndex <= MAX_RETRIES_PER_MODEL;
      attemptIndex += 1
    ) {
      const attemptNumber = attemptIndex + 1;
      const attemptNow = Date.now();
      const remainingGlobal = deadlineAt - attemptNow;
      const remainingModel = modelDeadlineAt - attemptNow;

      if (remainingGlobal <= 0 || remainingModel <= 0) break;
      if (attemptIndex > 0 && remainingModel < MIN_GENERATION_ATTEMPT_BUDGET_MS) {
        break;
      }

      const providerTimeout =
        candidate.provider === "gemini"
          ? GEMINI_ATTEMPT_TIMEOUT_MS
          : NVIDIA_ATTEMPT_TIMEOUT_MS;
      const timeoutMs = Math.max(
        1,
        Math.min(providerTimeout, remainingModel, remainingGlobal),
      );

      attemptedAny = true;

      try {
        const text = await runAttemptWithTimeout(
          (signal) => {
            if (candidate.provider === "gemini") {
              return new GeminiProvider(candidate.apiKey, candidate.model).generate(
                request,
                signal,
              );
            }
            return new NvidiaProvider(
              candidate.apiKey,
              candidate.model,
              config.nvidiaBaseUrl,
            ).generate(request, signal);
          },
          timeoutMs,
          deadlineAt,
          options.signal,
        );

        return {
          text,
          provider: candidate.provider,
          model: candidate.model,
          ...(firstFailure ? { fallbackReason: firstFailure } : {}),
        };
      } catch (error) {
        const failure = classifyProviderError(error, candidate.provider);
        logProviderFailure({
          provider: candidate.provider,
          model: candidate.model,
          status: failure.status,
          errorCode: failure.code,
          attempt: attemptNumber,
          requestId: options.requestId,
          kind: failure.kind,
        });

        const summary = `${candidate.provider} ${candidate.model} (${failure.code})`;
        failures.push(summary);
        if (!firstFailure) firstFailure = summary;

        if (failure.kind === "invalid-key") {
          if (candidate.ownKey) {
            throw new InvalidProviderKeyError(providerLabel(candidate.provider));
          }
          throw new Error(
            `${providerLabelFromCandidate(candidate)} rejected the server API key. Check the server configuration.`,
          );
        }

        if (failure.kind === "model-missing") {
          break;
        }

        if (failure.kind === "fatal") {
          throw new Error(
            `${providerLabel(candidate.provider)} rejected the generation request (${failure.status ?? failure.code}).`,
          );
        }

        anyRetryableFailure = true;
        if (failure.retryAfterSeconds && failure.retryAfterSeconds > maxRetryAfterSeconds) {
          maxRetryAfterSeconds = failure.retryAfterSeconds;
        }

        if (attemptIndex >= MAX_RETRIES_PER_MODEL) {
          break;
        }

        const delayMs = computeRetryDelayMs(
          attemptIndex,
          baseDelayMs,
          failure.retryAfterSeconds,
        );
        const afterFailureNow = Date.now();
        const remainingAfter = Math.min(modelDeadlineAt, deadlineAt) - afterFailureNow;
        if (remainingAfter - delayMs < MIN_GENERATION_ATTEMPT_BUDGET_MS) {
          break;
        }

        await sleep(delayMs);
      }
    }
  }

  if (anyRetryableFailure || failures.length > 0) {
    throw new ProvidersUnavailableError(
      maxRetryAfterSeconds > 0
        ? Math.min(300, maxRetryAfterSeconds)
        : DEFAULT_RETRY_AFTER_SECONDS,
    );
  }

  if (failures.length === 0) {
    if (Date.now() >= deadlineAt) {
      throw new ProvidersUnavailableError(DEFAULT_RETRY_AFTER_SECONDS);
    }
    throw new Error("No text-generation model could be attempted.");
  }

  throw new Error(`Text generation failed on every provider. ${failures.join("; ")}`);
}

function balancedObjectAt(text: string, start: number): string | null {
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < text.length; index += 1) {
    const character = text[index];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (character === "\\") {
        escaped = true;
      } else if (character === '"') {
        inString = false;
      }
      continue;
    }

    if (character === '"') {
      inString = true;
      continue;
    }

    if (character === "{") {
      depth += 1;
      continue;
    }

    if (character === "}") {
      depth -= 1;
      if (depth === 0) {
        return text.slice(start, index + 1);
      }
    }
  }

  return null;
}

/**
 * Extracts the first valid JSON object from model output. Handles markdown
 * fences and reasoning models that prepend a chain of thought.
 */
export function extractJsonObject(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const source = fenced?.[1] ?? text;

  for (
    let start = source.indexOf("{");
    start !== -1;
    start = source.indexOf("{", start + 1)
  ) {
    const candidate = balancedObjectAt(source, start);
    if (!candidate) continue;

    try {
      JSON.parse(candidate);
      return candidate;
    } catch {
      // Try the next opening brace; reasoning text may contain stray braces.
    }
  }

  throw new Error("The model returned text that did not contain valid JSON.");
}

export async function generateJson(
  request: GenerationRequest,
  uidOrOptions?: string | GenerationCallOptions,
): Promise<JsonGenerationResult> {
  const options = normalizeCallOptions(uidOrOptions);
  const result = await generateWithFallback(
    { ...request, json: true },
    options,
  );
  const jsonText = extractJsonObject(result.text);

  let data: unknown;
  try {
    data = JSON.parse(jsonText);
  } catch {
    throw new Error("The model returned invalid JSON.");
  }

  return { ...result, data };
}
