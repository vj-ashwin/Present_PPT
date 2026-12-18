import "server-only";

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

import type {
  ClassifiedProviderError,
  GenerationCallOptions,
  GenerationRequest,
  GenerationResult,
  JsonGenerationResult,
  ProviderFailureKind,
  TextGenerationProvider,
} from "@/lib/generation/provider-types";
import {
  DEFAULT_RETRY_AFTER_SECONDS,
  classifyProviderError,
} from "@/lib/generation/provider-errors";
import {
  computeRetryDelayMs,
  runAttemptWithTimeout,
  sleep,
} from "@/lib/generation/provider-retry";
import { extractJsonObject } from "@/lib/generation/json-extract";
import {
  GeminiProvider,
  GEMINI_ATTEMPT_TIMEOUT_MS,
} from "@/lib/generation/providers/gemini";
import {
  NvidiaProvider,
  NVIDIA_ATTEMPT_TIMEOUT_MS,
} from "@/lib/generation/providers/nvidia";

export { classifyProviderError, extractJsonObject };
export type {
  ClassifiedProviderError,
  GenerationCallOptions,
  GenerationRequest,
  GenerationResult,
  JsonGenerationResult,
  ProviderFailureKind,
  TextGenerationProvider,
};

const MAX_RETRIES_PER_MODEL = 2;
const RETRY_BASE_DELAY_MS = 500;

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
