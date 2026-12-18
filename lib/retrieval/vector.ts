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

interface CachedChunk {
  chunkId: string;
  text: string;
  sourceId: string;
  location: RetrievedChunk["location"];
  headingPath: string[];
  embedding: number[];
  provider: EmbeddingProvider;
}

// Reading every chunk costs one Firestore read each, and slide generation
// searches once per slide. Spark allows 50k reads a day, so chunks are kept
// in memory briefly and dropped whenever sources change.
const CHUNK_CACHE_TTL_MS = 2 * 60 * 1000;
const chunkCache = new Map<string, { at: number; chunks: CachedChunk[] }>();

export function invalidateChunkCache(uid: string, projectId: string): void {
  chunkCache.delete(`${uid}/${projectId}`);
}

export function invalidateAllChunkCaches(projectId: string): void {
  for (const key of chunkCache.keys()) {
    if (key.endsWith(`/${projectId}`)) chunkCache.delete(key);
  }
}

async function loadProjectChunks(
  uid: string,
  projectId: string,
): Promise<CachedChunk[]> {
  const key = `${uid}/${projectId}`;
  const hit = chunkCache.get(key);
  if (hit && Date.now() - hit.at < CHUNK_CACHE_TTL_MS) return hit.chunks;

  const projectRef = getAdminDb()
    .collection("users")
    .doc(uid)
    .collection("projects")
    .doc(projectId);

  const projectSnap = await projectRef.get();
  if (!projectSnap.exists) {
    throw new Error("Project not found.");
  }

  const chunksSnap = await projectRef.collection("chunks").get();
  const chunks: CachedChunk[] = [];
  for (const doc of chunksSnap.docs) {
    const data = doc.data();
    if (!Array.isArray(data.embedding) || data.embedding.length === 0) continue;
    chunks.push({
      chunkId: doc.id,
      text: data.text,
      sourceId: data.sourceId,
      location: data.location,
      headingPath: Array.isArray(data.headingPath) ? data.headingPath : [],
      embedding: data.embedding,
      provider: data.embeddingProvider === "nvidia" ? "nvidia" : "gemini",
    });
  }
  chunkCache.set(key, { at: Date.now(), chunks });
  return chunks;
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

  const cached = await loadProjectChunks(uid, projectId);
  if (cached.length === 0) {
    return [];
  }

  const scored: RetrievedChunk[] = [];

  for (const chunk of cached) {
    const queryVector = queryEmbeddings
      ? queryEmbeddings[chunk.provider]
      : queryEmbedding;

    if (!queryVector) {
      continue;
    }

    const score = cosineSimilarity(queryVector, chunk.embedding);

    if (score < minScore) {
      continue;
    }

    scored.push({
      chunkId: chunk.chunkId,
      text: chunk.text,
      sourceId: chunk.sourceId,
      location: chunk.location,
      headingPath: chunk.headingPath,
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