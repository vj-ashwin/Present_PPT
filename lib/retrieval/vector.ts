import "server-only";

import { getAdminDb } from "@/lib/firebase/admin";
import type { EmbeddingProvider } from "@/lib/projects/types";
import { cosineSimilarity } from "./math";

export interface RetrievedChunk {
  chunkId: string;
  text: string;
  sourceId: string;
  location:
    | { kind: "page"; page: number }
    | { kind: "timestamp"; seconds: number }
    | { kind: "url"; url: string };
  headingPath: string[];
  score: number;
}

export interface SearchOptions {
  projectId: string;
  uid: string;
  /**
   * Legacy single-provider query vector. New callers should pass
   * `queryEmbeddings` so each chunk is scored against its own model.
   */
  queryEmbedding?: number[];
  queryEmbeddings?: Partial<Record<EmbeddingProvider, number[]>>;
  topK?: number;
  minScore?: number;
}

/**
 * Providers used by the project's stored chunks. Sources without a recorded
 * provider predate the NVIDIA fallback and were embedded with Gemini.
 */
export async function getProjectEmbeddingProviders(
  uid: string,
  projectId: string,
): Promise<EmbeddingProvider[]> {
  const db = getAdminDb();
  const projectRef = db
    .collection("users")
    .doc(uid)
    .collection("projects")
    .doc(projectId);

  const sourcesSnap = await projectRef.collection("sources").get();
  const providers = new Set<EmbeddingProvider>();

  for (const doc of sourcesSnap.docs) {
    const data = doc.data();
    // Only ready sources have chunks in retrieval; failed sources are cleaned
    // up and an in-flight source has not written any chunks yet.
    if (data.status !== "ready") continue;

    const provider = data.embeddingProvider;
    if (provider === "nvidia" || provider === "mixed") {
      providers.add("nvidia");
    }
    if (provider !== "nvidia") {
      providers.add("gemini");
    }
  }

  if (providers.size === 0) {
    providers.add("gemini");
  }

  return [...providers];
}

export async function searchChunks(
  options: SearchOptions,
): Promise<RetrievedChunk[]> {
  const {
    projectId,
    uid,
    queryEmbedding,
    queryEmbeddings,
    topK = 12,
    minScore = 0.25,
  } = options;

  const db = getAdminDb();
  const projectRef = db
    .collection("users")
    .doc(uid)
    .collection("projects")
    .doc(projectId);

  const projectSnap = await projectRef.get();
  if (!projectSnap.exists) {
    throw new Error("Project not found.");
  }

  const chunksSnap = await projectRef.collection("chunks").get();
  if (chunksSnap.empty) {
    return [];
  }

  const scored: RetrievedChunk[] = [];

  for (const doc of chunksSnap.docs) {
    const data = doc.data();
    const embedding = data.embedding;

    if (!Array.isArray(embedding) || embedding.length === 0) {
      continue;
    }

    const provider: EmbeddingProvider =
      data.embeddingProvider === "nvidia" ? "nvidia" : "gemini";
    const queryVector = queryEmbeddings
      ? queryEmbeddings[provider]
      : queryEmbedding;

    if (!queryVector) {
      continue;
    }

    const score = cosineSimilarity(queryVector, embedding);

    if (score < minScore) {
      continue;
    }

    scored.push({
      chunkId: doc.id,
      text: data.text,
      sourceId: data.sourceId,
      location: data.location,
      headingPath: Array.isArray(data.headingPath) ? data.headingPath : [],
      score,
    });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}

export async function getChunksBySourceIds(
  uid: string,
  projectId: string,
  sourceIds: string[],
): Promise<RetrievedChunk[]> {
  const db = getAdminDb();
  const projectRef = db
    .collection("users")
    .doc(uid)
    .collection("projects")
    .doc(projectId);

  const scored: RetrievedChunk[] = [];

  for (const sourceId of sourceIds) {
    const chunksSnap = await projectRef
      .collection("chunks")
      .where("sourceId", "==", sourceId)
      .get();

    for (const doc of chunksSnap.docs) {
      const data = doc.data();
      scored.push({
        chunkId: doc.id,
        text: data.text,
        sourceId: data.sourceId,
        location: data.location,
        headingPath: Array.isArray(data.headingPath) ? data.headingPath : [],
        score: 1,
      });
    }
  }

  return scored;
}