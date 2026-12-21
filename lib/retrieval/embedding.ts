import "server-only";

import { GoogleGenAI } from "@google/genai";
import type {
  EmbeddingProvider,
  SourceEmbeddingProvider,
} from "@/lib/projects/types";
import { planEmbeddingBatches } from "@/lib/retrieval/batching";
import { loadByokKeys } from "@/lib/auth/byok";
import { assertNotOwnKeyOnly } from "@/lib/admin/access";
import {
  allowedTiers,
  cooldownSeconds,
  getTierKeys,
  isVerifiedAdminUid,
  markTierUnavailable,
  type KeyTier,
} from "@/lib/generation/key-tiers";

const DEFAULT_GEMINI_EMBEDDING_MODEL = "gemini-embedding-001";
const GEMINI_EMBEDDING_DIMENSIONS = 768;
// Verified available on the NVIDIA NIM embeddings endpoint for this project.
const DEFAULT_NVIDIA_EMBEDDING_MODEL = "nvidia/nemotron-3.5-embed-1b";
const DEFAULT_NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1";

const MAX_INPUT_CHARS = 6000;
const BATCH_PACING_MS = 1000;
/** Three retries after the first attempt, as required by the Phase 3 quota fix. */
const RETRY_DELAYS_MS = [2000, 5000, 10000] as const;
const GEMINI_TIMEOUT_MS = 60_000;
const NVIDIA_TIMEOUT_MS = 60_000;

export interface EmbeddedText {
  embedding: number[];
  provider: EmbeddingProvider;
  model: string;
  dimensions: number;
}

export interface EmbeddingProgress {
  completed: number;
  total: number;
}

export interface EmbedTextsOptions {
  onProgress?: (progress: EmbeddingProgress) => void | Promise<void>;
}

export interface QueryEmbedding {
  embedding: number[];
  provider: EmbeddingProvider;
  model: string;
  dimensions: number;
}

class GeminiQuotaError extends Error {
  constructor() {
    super("Gemini embedding quota was exceeded after retries.");
    this.name = "GeminiQuotaError";
  }
}

let geminiClient: GoogleGenAI | undefined;
let geminiClientApiKey: string | undefined;

function readEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  if (!value) return undefined;
  return value.replace(/^["']|["']$/g, "");
}

export function getGeminiEmbeddingModel(): string {
  return readEnv("GEMINI_EMBEDDING_MODEL") ?? DEFAULT_GEMINI_EMBEDDING_MODEL;
}

export function getNvidiaEmbeddingModel(): string {
  return readEnv("NVIDIA_EMBEDDING_MODEL") ?? DEFAULT_NVIDIA_EMBEDDING_MODEL;
}

interface EmbeddingKeySet {
  geminiKey?: string;
  nvidiaKey?: string;
  byokActive: boolean;
  /** Server key tier, or undefined for the user's own keys. */
  tier?: KeyTier;
}

/**
 * Key sets in the order they should be tried. Own-key users get exactly their
 * own keys. Everyone else gets T1, then T2, then T3 for verified admins; a
 * tier whose keys are cooling down after a quota error is left out.
 */
async function resolveEmbeddingKeySets(uid?: string): Promise<EmbeddingKeySet[]> {
  if (uid) {
    const byok = await loadByokKeys(uid);
    if (byok.geminiApiKey || byok.nvidiaApiKey) {
      // Own-key users are strictly isolated to the keys they saved. They never
      // fall back to the server keys or to a provider they did not supply.
      return [
        {
          geminiKey: byok.geminiApiKey,
          nvidiaKey: byok.nvidiaApiKey,
          byokActive: true,
        },
      ];
    }
  }

  const isAdmin = uid ? await isVerifiedAdminUid(uid) : false;
  if (uid && !isAdmin) await assertNotOwnKeyOnly(uid);
  const sets: EmbeddingKeySet[] = [];
  for (const tier of allowedTiers(isAdmin)) {
    const keys = getTierKeys(tier);
    const geminiKey =
      keys.gemini && (await cooldownSeconds(tier, "gemini")) === 0
        ? keys.gemini
        : undefined;
    const nvidiaKey =
      keys.nvidia && (await cooldownSeconds(tier, "nvidia")) === 0
        ? keys.nvidia
        : undefined;
    if (geminiKey || nvidiaKey) {
      sets.push({ geminiKey, nvidiaKey, byokActive: false, tier });
    }
  }
  return sets;
}

function isTierExhaustedError(error: unknown): boolean {
  const message = errorText(error);
  return /quota|RESOURCE_EXHAUSTED|\b429\b|rate.?limit/i.test(message);
}

async function markSetExhausted(set: EmbeddingKeySet): Promise<void> {
  if (!set.tier) return;
  if (set.geminiKey) await markTierUnavailable(set.tier, "gemini", "exhausted");
  if (set.nvidiaKey) await markTierUnavailable(set.tier, "nvidia", "exhausted");
}
function missingEmbeddingKeyMessage(
  provider: "gemini" | "nvidia",
  byokActive: boolean,
): string {
  if (provider === "gemini") {
    return byokActive
      ? "Your saved API keys do not include a Gemini key. Add it in Settings to use Gemini embeddings."
      : "GEMINI_API_KEY is not configured on the server. Embeddings cannot be generated.";
  }
  return byokActive
    ? "Your saved API keys do not include an NVIDIA key. Add it in Settings to use NVIDIA embeddings."
    : "NVIDIA_API_KEY is not configured on the server. Embedding fallback is unavailable.";
}

function getGeminiClient(apiKey: string | undefined): GoogleGenAI {
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is not configured on the server. Embeddings cannot be generated.",
    );
  }

  if (!geminiClient || geminiClientApiKey !== apiKey) {
    geminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { timeout: GEMINI_TIMEOUT_MS },
    });
    geminiClientApiKey = apiKey;
  }

  return geminiClient;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isQuotaError(error: unknown): boolean {
  const message = errorText(error).toUpperCase();
  return (
    message.includes("RESOURCE_EXHAUSTED") || /\b429\b/.test(message)
  );
}

function isRetryableGeminiError(error: unknown): boolean {
  const message = errorText(error).toUpperCase();
  return (
    isQuotaError(error) ||
    message.includes("UNAVAILABLE") ||
    /\b(500|503)\b/.test(message) ||
    message.includes("ECONNRESET") ||
    message.includes("FETCH FAILED")
  );
}

function friendlyGeminiError(error: unknown): string {
  if (isQuotaError(error)) {
    return "Gemini embedding quota was exceeded. Wait a moment and try again.";
  }

  const message = errorText(error);
  if (
    message.includes("API key") ||
    message.includes("API_KEY") ||
    /\b(401|403)\b/.test(message)
  ) {
    return "The Gemini API key was rejected. Check GEMINI_API_KEY on the server.";
  }

  if (message.includes("incomplete") || message.includes("empty embedding")) {
    return "Gemini returned an incomplete embedding response. No chunks were saved.";
  }

  return "Gemini embeddings failed. No chunks were saved.";
}

async function sleep(milliseconds: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function embedGeminiBatch(
  batch: string[],
  taskType: "RETRIEVAL_DOCUMENT" | "RETRIEVAL_QUERY",
  apiKey: string | undefined,
): Promise<number[][]> {
  const ai = getGeminiClient(apiKey);

  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      const response = await ai.models.embedContent({
        model: getGeminiEmbeddingModel(),
        contents: batch,
        config: {
          taskType,
          outputDimensionality: GEMINI_EMBEDDING_DIMENSIONS,
        },
      });

      const embeddings = response.embeddings;
      if (!embeddings || embeddings.length !== batch.length) {
        throw new Error(
          "Gemini returned an incomplete embedding response. No chunks were saved.",
        );
      }

      return embeddings.map((result) => {
        if (!result.values || result.values.length === 0) {
          throw new Error(
            "Gemini returned an empty embedding. No chunks were saved.",
          );
        }
        return result.values;
      });
    } catch (error) {
      const canRetry =
        attempt < RETRY_DELAYS_MS.length && isRetryableGeminiError(error);

      if (canRetry) {
        await sleep(RETRY_DELAYS_MS[attempt]);
        continue;
      }

      if (isQuotaError(error)) {
        throw new GeminiQuotaError();
      }

      throw new Error(friendlyGeminiError(error));
    }
  }

  throw new GeminiQuotaError();
}

interface NvidiaEmbeddingItem {
  index?: number;
  embedding?: number[];
}

interface NvidiaEmbeddingResponse {
  data?: NvidiaEmbeddingItem[];
  detail?: string;
  error?: { message?: string };
}

class NvidiaRequestError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "NvidiaRequestError";
    this.status = status;
  }
}

async function requestNvidiaBatch(
  batch: string[],
  inputType: "passage" | "query",
  apiKey: string,
  baseUrl: string,
  model: string,
): Promise<number[][]> {
  let response: Response;
  try {
    response = await fetch(`${baseUrl}/embeddings`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        input: batch,
        input_type: inputType,
        encoding_format: "float",
        truncate: "END",
      }),
      signal: AbortSignal.timeout(NVIDIA_TIMEOUT_MS),
    });
  } catch (error) {
    const message =
      error instanceof Error && error.name === "TimeoutError"
        ? "Request timed out after 60 seconds."
        : errorText(error);
    throw new Error(`NVIDIA embedding request failed: ${message}`);
  }

  const raw = await response.text();

  if (!response.ok) {
    let detail = raw.slice(0, 400);
    try {
      const parsed = JSON.parse(raw) as NvidiaEmbeddingResponse;
      detail = parsed.detail ?? parsed.error?.message ?? detail;
    } catch {
      // The raw body is already a useful, truncated error message.
    }
    throw new NvidiaRequestError(
      `NVIDIA embedding request failed (HTTP ${response.status}): ${
        detail || "unknown error"
      }`,
      response.status,
    );
  }

  let data: NvidiaEmbeddingResponse;
  try {
    data = JSON.parse(raw) as NvidiaEmbeddingResponse;
  } catch {
    throw new Error("NVIDIA returned a non-JSON embedding response.");
  }

  const items = data.data;
  if (!Array.isArray(items) || items.length !== batch.length) {
    throw new Error(
      "NVIDIA returned an incomplete embedding response. No chunks were saved.",
    );
  }

  const ordered = [...items].sort(
    (left, right) => (left.index ?? 0) - (right.index ?? 0),
  );

  return ordered.map((item) => {
    if (!Array.isArray(item.embedding) || item.embedding.length === 0) {
      throw new Error(
        "NVIDIA returned an empty embedding. No chunks were saved.",
      );
    }
    return item.embedding;
  });
}

async function embedNvidiaBatch(
  batch: string[],
  inputType: "passage" | "query",
  apiKey: string | undefined,
): Promise<number[][]> {
  if (!apiKey) {
    throw new Error(
      "NVIDIA_API_KEY is not configured on the server. Embedding fallback is unavailable.",
    );
  }

  const baseUrl = (
    readEnv("NVIDIA_BASE_URL") ?? DEFAULT_NVIDIA_BASE_URL
  ).replace(/\/+$/, "");
  const model = getNvidiaEmbeddingModel();

  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      return await requestNvidiaBatch(batch, inputType, apiKey, baseUrl, model);
    } catch (error) {
      const status = error instanceof NvidiaRequestError ? error.status : null;
      const retryable =
        status === 429 || (status !== null && status >= 500);

      if (retryable && attempt < RETRY_DELAYS_MS.length) {
        console.warn(
          `NVIDIA embedding request was rate-limited or unavailable (HTTP ${status}); retrying in ${RETRY_DELAYS_MS[attempt]}ms.`,
        );
        await sleep(RETRY_DELAYS_MS[attempt]);
        continue;
      }

      throw error;
    }
  }

  throw new Error("NVIDIA embeddings failed after retries.");
}

/**
 * Embeds document chunks in batches of up to 100. Gemini is tried first; after
 * three quota retries the remaining batches switch to NVIDIA NIM when a key is
 * configured. Each returned embedding carries the provider that produced it so
 * retrieval can embed the query the same way.
 */
export async function embedTexts(
  texts: string[],
  options: EmbedTextsOptions = {},
  uid?: string,
): Promise<EmbeddedText[]> {
  if (texts.length === 0) return [];

  const cleaned = texts.map((text) => text.trim().slice(0, MAX_INPUT_CHARS));
  if (cleaned.some((text) => text.length === 0)) {
    throw new Error("A source chunk was empty; no chunks were saved.");
  }

  const keySets = await resolveEmbeddingKeySets(uid);
  if (keySets.length === 0) {
    throw new Error(
      "The shared AI capacity is busy right now. Try again in a minute, or add your own API key in Settings.",
    );
  }

  let lastError: unknown;
  for (let index = 0; index < keySets.length; index += 1) {
    const keySet = keySets[index];
    if (!keySet) continue;
    try {
      return await embedWithKeys(cleaned, texts.length, options, keySet);
    } catch (error) {
      lastError = error;
      if (!keySet.tier || !isTierExhaustedError(error)) throw error;
      await markSetExhausted(keySet);
    }
  }
  throw lastError;
}

async function embedWithKeys(
  cleaned: string[],
  expectedCount: number,
  options: EmbedTextsOptions,
  keys: EmbeddingKeySet,
): Promise<EmbeddedText[]> {
  const geminiKey = keys.geminiKey;
  const nvidiaKey = keys.nvidiaKey;
  const hasGeminiKey = Boolean(geminiKey);
  const hasNvidiaKey = Boolean(nvidiaKey);

  if (!hasGeminiKey && !hasNvidiaKey) {
    throw new Error(
      keys.byokActive
        ? "Your saved API keys do not include a Gemini or NVIDIA key. Add one in Settings to embed sources."
        : "No embedding provider is configured. Set GEMINI_API_KEY or NVIDIA_API_KEY on the server.",
    );
  }

  const total = cleaned.length;
  const geminiModel = getGeminiEmbeddingModel();
  const nvidiaModel = getNvidiaEmbeddingModel();
  const batches = planEmbeddingBatches(cleaned);
  const results: EmbeddedText[] = [];
  let provider: EmbeddingProvider = hasGeminiKey ? "gemini" : "nvidia";

  for (let index = 0; index < batches.length; index += 1) {
    if (index > 0) {
      await sleep(BATCH_PACING_MS);
    }

    const batch = batches[index];
    if (!batch) continue;

    const batchProvider = provider;
    let batchEmbeddings: number[][];

    if (batchProvider === "gemini") {
      try {
        batchEmbeddings = await embedGeminiBatch(batch, "RETRIEVAL_DOCUMENT", geminiKey);
      } catch (error) {
        if (error instanceof GeminiQuotaError && hasNvidiaKey) {
          console.warn(
            "Gemini embedding quota was exhausted after retries; switching the remaining batches to NVIDIA NIM.",
          );
          provider = "nvidia";
          batchEmbeddings = await embedNvidiaBatch(batch, "passage", nvidiaKey);
        } else if (error instanceof GeminiQuotaError) {
          throw new Error(
            "Gemini embedding quota was exceeded after 3 retries. Set NVIDIA_API_KEY to enable automatic fallback, or try again later.",
          );
        } else {
          throw error;
        }
      }
    } else {
      batchEmbeddings = await embedNvidiaBatch(batch, "passage", nvidiaKey);
    }

    const finalProvider = provider;
    const model = finalProvider === "gemini" ? geminiModel : nvidiaModel;

    results.push(
      ...batchEmbeddings.map((embedding) => ({
        embedding,
        provider: finalProvider,
        model,
        dimensions: embedding.length,
      })),
    );

    await options.onProgress?.({
      completed: results.length,
      total,
    });
  }

  if (results.length !== expectedCount) {
    throw new Error(
      "The embedding providers returned a different number of embeddings than chunks. No chunks were saved.",
    );
  }

  return results;
}

/**
 * Embeds a search query with the same provider that embedded the stored chunks.
 */
export async function embedQuery(
  text: string,
  provider: EmbeddingProvider = "gemini",
  uid?: string,
): Promise<QueryEmbedding> {
  const trimmed = text.trim().slice(0, MAX_INPUT_CHARS);
  if (!trimmed) {
    throw new Error("Query text is empty; cannot embed.");
  }

  const allSets = await resolveEmbeddingKeySets(uid);
  const keySets = allSets.filter((set) =>
    provider === "nvidia" ? Boolean(set.nvidiaKey) : Boolean(set.geminiKey),
  );
  if (keySets.length === 0) {
    throw new Error(
      allSets.length === 0
        ? "The shared AI capacity is busy right now. Try again in a minute, or add your own API key in Settings."
        : missingEmbeddingKeyMessage(provider, allSets[0]?.byokActive ?? false),
    );
  }

  let lastError: unknown;
  for (const keySet of keySets) {
    try {
      return await embedQueryWithKeys(trimmed, provider, keySet);
    } catch (error) {
      lastError = error;
      if (!keySet.tier || !isTierExhaustedError(error)) throw error;
      if (provider === "nvidia" && keySet.nvidiaKey) {
        await markTierUnavailable(keySet.tier, "nvidia", "exhausted");
      } else if (keySet.geminiKey) {
        await markTierUnavailable(keySet.tier, "gemini", "exhausted");
      }
    }
  }
  throw lastError;
}

async function embedQueryWithKeys(
  trimmed: string,
  provider: EmbeddingProvider,
  keys: EmbeddingKeySet,
): Promise<QueryEmbedding> {
  if (provider === "nvidia") {
    if (!keys.nvidiaKey) {
      throw new Error(missingEmbeddingKeyMessage("nvidia", keys.byokActive));
    }
    const [embedding] = await embedNvidiaBatch([trimmed], "query", keys.nvidiaKey);
    if (!embedding) {
      throw new Error("NVIDIA returned an empty query embedding.");
    }

    return {
      embedding,
      provider,
      model: getNvidiaEmbeddingModel(),
      dimensions: embedding.length,
    };
  }

  if (!keys.geminiKey) {
    throw new Error(missingEmbeddingKeyMessage("gemini", keys.byokActive));
  }

  let embedding: number[] | undefined;
  try {
    [embedding] = await embedGeminiBatch([trimmed], "RETRIEVAL_QUERY", keys.geminiKey);
  } catch (error) {
    if (error instanceof GeminiQuotaError) {
      throw new Error(
        "Gemini query embedding quota was exceeded after 3 retries. Wait a moment and try again.",
      );
    }
    throw error;
  }

  if (!embedding) {
    throw new Error("Gemini returned an empty query embedding.");
  }

  return {
    embedding,
    provider: "gemini",
    model: getGeminiEmbeddingModel(),
    dimensions: embedding.length,
  };
}

/**
 * Embeds one query once per provider present in the project. Retrieval then
 * scores each chunk against a vector from its own embedding model.
 */
export async function embedQueryForProviders(
  text: string,
  providers: EmbeddingProvider[],
  uid?: string,
): Promise<Partial<Record<EmbeddingProvider, number[]>>> {
  const uniqueProviders = [...new Set(providers)];

  const entries = await Promise.all(
    uniqueProviders.map(async (provider) => {
      const result = await embedQuery(text, provider, uid);
      return [provider, result.embedding] as const;
    }),
  );

  return Object.fromEntries(entries) as Partial<
    Record<EmbeddingProvider, number[]>
  >;
}

export function summarizeEmbeddingProviders(
  embedded: EmbeddedText[],
): SourceEmbeddingProvider | null {
  if (embedded.length === 0) return null;

  const providers = new Set(embedded.map((item) => item.provider));
  if (providers.size === 1) {
    return [...providers][0] ?? null;
  }

  return "mixed";
}
