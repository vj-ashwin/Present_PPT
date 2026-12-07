import "server-only";

import { GoogleGenAI } from "@google/genai";

const EMBEDDING_MODEL = "gemini-embedding-001";
const EMBEDDING_DIMENSIONS = 768;
const BATCH_SIZE = 16;
const MAX_INPUT_CHARS = 6000;
const RETRY_DELAYS_MS = [750, 2000, 4000];

let client: GoogleGenAI | undefined;

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is not configured on the server. Embeddings cannot be generated.",
    );
  }

  client ??= new GoogleGenAI({ apiKey });
  return client;
}

function isRetryable(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes("UNAVAILABLE") ||
    message.includes("RESOURCE_EXHAUSTED") ||
    message.includes('"code":429') ||
    message.includes('"code":500') ||
    message.includes('"code":503') ||
    message.includes("ECONNRESET") ||
    message.includes("fetch failed")
  );
}

function friendlyMessage(error: unknown): string {
  if (!(error instanceof Error)) {
    return "Gemini embeddings failed.";
  }

  if (
    error.message.includes("RESOURCE_EXHAUSTED") ||
    error.message.includes('"code":429')
  ) {
    return "Gemini embedding quota was exceeded. Wait a moment and try again.";
  }

  if (error.message.includes("API key") || error.message.includes("API_KEY")) {
    return "The Gemini API key was rejected. Check GEMINI_API_KEY on the server.";
  }

  return "Gemini embeddings failed. No chunks were saved.";
}

async function sleep(milliseconds: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function embedBatch(batch: string[]): Promise<number[][]> {
  const ai = getClient();

  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      const response = await ai.models.embedContent({
        model: EMBEDDING_MODEL,
        contents: batch,
        config: {
          taskType: "RETRIEVAL_DOCUMENT",
          outputDimensionality: EMBEDDING_DIMENSIONS,
        },
      });

      const batchEmbeddings = response.embeddings;
      if (!batchEmbeddings || batchEmbeddings.length !== batch.length) {
        throw new Error(
          "Gemini returned an incomplete embedding response. No chunks were saved.",
        );
      }

      return batchEmbeddings.map((result) => {
        if (!result.values || result.values.length === 0) {
          throw new Error(
            "Gemini returned an empty embedding. No chunks were saved.",
          );
        }
        return result.values;
      });
    } catch (error) {
      const canRetry =
        attempt < RETRY_DELAYS_MS.length && isRetryable(error);

      if (!canRetry) {
        throw new Error(friendlyMessage(error));
      }

      await sleep(RETRY_DELAYS_MS[attempt]);
    }
  }

  throw new Error("Gemini embeddings failed. No chunks were saved.");
}

/**
 * Generates Gemini embeddings in small batches. The returned array is in the
 * same order as the input so chunk metadata can be matched by index.
 */
export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];

  const embeddings: number[][] = [];

  for (let start = 0; start < texts.length; start += BATCH_SIZE) {
    const batch = texts
      .slice(start, start + BATCH_SIZE)
      .map((text) => text.trim().slice(0, MAX_INPUT_CHARS));

    if (batch.some((text) => text.length === 0)) {
      throw new Error("A source chunk was empty; no chunks were saved.");
    }

    embeddings.push(...(await embedBatch(batch)));
  }

  if (embeddings.length !== texts.length) {
    throw new Error(
      "Gemini returned a different number of embeddings than chunks. No chunks were saved.",
    );
  }

  return embeddings;
}

export const EMBEDDING_CONFIG = {
  model: EMBEDDING_MODEL,
  dimensions: EMBEDDING_DIMENSIONS,
} as const;
