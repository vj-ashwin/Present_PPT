import "server-only";

import { GoogleGenAI } from "@google/genai";

const EMBEDDING_MODEL = "gemini-embedding-001";
const EMBEDDING_DIMENSIONS = 768;
const MAX_INPUT_CHARS = 6000;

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

export async function embedQuery(text: string): Promise<number[]> {
  const trimmed = text.trim().slice(0, MAX_INPUT_CHARS);
  if (!trimmed) {
    throw new Error("Query text is empty; cannot embed.");
  }

  const ai = getClient();
  const response = await ai.models.embedContent({
    model: EMBEDDING_MODEL,
    contents: [trimmed],
    config: {
      taskType: "RETRIEVAL_QUERY",
      outputDimensionality: EMBEDDING_DIMENSIONS,
    },
  });

  const embedding = response.embeddings?.[0]?.values;
  if (!embedding || embedding.length === 0) {
    throw new Error("Gemini returned an empty query embedding.");
  }

  return embedding;
}

export const EMBEDDING_CONFIG = {
  model: EMBEDDING_MODEL,
  dimensions: EMBEDDING_DIMENSIONS,
} as const;