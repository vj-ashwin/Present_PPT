import "server-only";

import { getAdminDb } from "@/lib/firebase/admin";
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
  queryEmbedding: number[];
  topK?: number;
  minScore?: number;
}

export async function searchChunks(
  options: SearchOptions,
): Promise<RetrievedChunk[]> {
  const { projectId, uid, queryEmbedding, topK = 12, minScore = 0.25 } = options;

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

    const score = cosineSimilarity(queryEmbedding, embedding);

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