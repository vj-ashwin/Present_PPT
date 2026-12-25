import "server-only";

import { FieldValue, type DocumentReference } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase/admin";
import type { EmbeddingProvider } from "@/lib/projects/types";
import type { Citation } from "@/lib/validation/outline-schema";
import { PAGE_TOLERANCE } from "./citations";
import { packVectors, unpackVectors, vectorsPerPack } from "./pack";
import { rankByProvider, type VectorEntry } from "./ranking";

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

type ChunkText = Omit<RetrievedChunk, "score">;

interface ProjectIndex {
  entries: VectorEntry[];
  providers: EmbeddingProvider[];
}

// A search needs every vector but only the top few chunk texts. Vectors live in
// a few packed documents (see pack.ts), so a cold search costs about one read
// per pack plus one per returned passage; both are cached briefly in memory and
// dropped whenever sources change.
/** Firestore allows up to 30 values in one `in` filter. */
const MAX_IN_VALUES = 30;
const INDEX_CACHE_TTL_MS = 2 * 60 * 1000;
const indexCache = new Map<string, { at: number; index: ProjectIndex }>();
const TEXT_CACHE_MAX = 600;
const textCache = new Map<string, ChunkText>();
const LEGACY_STRIP_BATCH = 400;

export function invalidateChunkCache(uid: string, projectId: string): void {
  indexCache.delete(`${uid}/${projectId}`);
}

export function invalidateAllChunkCaches(projectId: string): void {
  for (const key of indexCache.keys()) {
    if (key.endsWith(`/${projectId}`)) indexCache.delete(key);
  }
  for (const key of sourceChunkCache.keys()) {
    if (key.includes(`/${projectId}/`)) sourceChunkCache.delete(key);
  }
}

function providerOf(value: unknown): EmbeddingProvider {
  return value === "nvidia" ? "nvidia" : "gemini";
}

function entriesFromPack(
  chunkIds: string[],
  sourceId: string,
  provider: EmbeddingProvider,
  vectors: Float32Array[],
): VectorEntry[] {
  return chunkIds.map((chunkId, index) => ({
    chunkId,
    sourceId,
    provider,
    vector: vectors[index],
  }));
}

/**
 * Chunks written before packed storage keep their vector inline. Pack them once,
 * then drop the inline array, so later searches never read them again.
 * Pack documents are created (not overwritten) so concurrent migrations agree.
 */
async function migrateLegacySource(
  projectRef: DocumentReference,
  sourceId: string,
): Promise<VectorEntry[]> {
  const snapshot = await projectRef
    .collection("chunks")
    .where("sourceId", "==", sourceId)
    .get();

  const groups = new Map<
    string,
    Array<{ id: string; vector: number[]; model: string; provider: EmbeddingProvider }>
  >();
  const inlineDocs: DocumentReference[] = [];

  for (const doc of snapshot.docs) {
    const data = doc.data();
    if (!Array.isArray(data.embedding) || data.embedding.length === 0) continue;
    inlineDocs.push(doc.ref);
    const provider = providerOf(data.embeddingProvider);
    const model = typeof data.embeddingModel === "string" ? data.embeddingModel : "";
    const key = `${provider}|${model}|${data.embedding.length}`;
    const list = groups.get(key) ?? [];
    list.push({ id: doc.id, vector: data.embedding as number[], model, provider });
    groups.set(key, list);
  }

  const entries: VectorEntry[] = [];
  let groupNumber = 0;
  for (const list of groups.values()) {
    const dimensions = list[0].vector.length;
    const per = vectorsPerPack(dimensions);
    for (let start = 0; start < list.length; start += per) {
      const slice = list.slice(start, start + per);
      const data = packVectors(slice.map((item) => item.vector));
      const packRef = projectRef
        .collection("embeddings")
        .doc(`${sourceId}-legacy-${groupNumber}-${start / per}`);
      try {
        await packRef.create({
          sourceId,
          partIndex: 0,
          provider: slice[0].provider,
          model: slice[0].model,
          dimensions,
          count: slice.length,
          chunkIds: slice.map((item) => item.id),
          data,
          createdAt: FieldValue.serverTimestamp(),
        });
      } catch (error) {
        const code = (error as { code?: unknown }).code;
        if (code !== 6 && code !== "already-exists") throw error;
      }
      entries.push(
        ...entriesFromPack(
          slice.map((item) => item.id),
          sourceId,
          slice[0].provider,
          unpackVectors(data, dimensions, slice.length),
        ),
      );
    }
    groupNumber += 1;
  }

  // Dropping the inline vectors also drops their index entries. A failure here
  // is harmless: the next search simply finds the pack already present.
  try {
    for (let start = 0; start < inlineDocs.length; start += LEGACY_STRIP_BATCH) {
      const batch = getAdminDb().batch();
      for (const ref of inlineDocs.slice(start, start + LEGACY_STRIP_BATCH)) {
        batch.update(ref, { embedding: FieldValue.delete(), packed: true });
      }
      await batch.commit();
    }
  } catch (error) {
    console.error("Could not strip migrated inline embeddings:", error);
  }

  return entries;
}

async function loadProjectIndex(
  uid: string,
  projectId: string,
): Promise<ProjectIndex> {
  const key = `${uid}/${projectId}`;
  const hit = indexCache.get(key);
  if (hit && Date.now() - hit.at < INDEX_CACHE_TTL_MS) return hit.index;

  const projectRef = getAdminDb()
    .collection("users")
    .doc(uid)
    .collection("projects")
    .doc(projectId);

  const [projectSnap, sourcesSnap, packsSnap] = await Promise.all([
    projectRef.get(),
    projectRef.collection("sources").select("chunkCount").get(),
    projectRef.collection("embeddings").get(),
  ]);
  if (!projectSnap.exists) {
    throw new Error("Project not found.");
  }

  const entries: VectorEntry[] = [];
  const packedSources = new Set<string>();

  for (const doc of packsSnap.docs) {
    const data = doc.data();
    const sourceId = String(data.sourceId ?? "");
    const dimensions = Number(data.dimensions);
    const count = Number(data.count);
    const chunkIds = Array.isArray(data.chunkIds) ? (data.chunkIds as string[]) : [];
    if (!sourceId || !data.data || chunkIds.length !== count) continue;

    packedSources.add(sourceId);
    entries.push(
      ...entriesFromPack(
        chunkIds,
        sourceId,
        providerOf(data.provider),
        unpackVectors(data.data as Uint8Array, dimensions, count),
      ),
    );
  }

  for (const source of sourcesSnap.docs) {
    const chunkCount = Number(source.data().chunkCount ?? 0);
    if (chunkCount > 0 && !packedSources.has(source.id)) {
      entries.push(...(await migrateLegacySource(projectRef, source.id)));
    }
  }

  const providers = [...new Set(entries.map((entry) => entry.provider))] as EmbeddingProvider[];
  const index: ProjectIndex = {
    entries,
    providers: providers.length > 0 ? providers : ["gemini"],
  };
  indexCache.set(key, { at: Date.now(), index });
  return index;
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
 * Providers used by the project's stored chunks. Chunks without a recorded
 * provider predate the NVIDIA fallback and were embedded with Gemini.
 */
export async function getProjectEmbeddingProviders(
  uid: string,
  projectId: string,
): Promise<EmbeddingProvider[]> {
  return (await loadProjectIndex(uid, projectId)).providers;
}

async function loadChunkTexts(
  uid: string,
  projectId: string,
  chunkIds: string[],
): Promise<Map<string, ChunkText>> {
  const result = new Map<string, ChunkText>();
  const missing: string[] = [];
  for (const id of chunkIds) {
    const cached = textCache.get(`${projectId}/${id}`);
    if (cached) result.set(id, cached);
    else missing.push(id);
  }

  if (missing.length > 0) {
    const db = getAdminDb();
    const chunks = db
      .collection("users")
      .doc(uid)
      .collection("projects")
      .doc(projectId)
      .collection("chunks");
    const snaps = await db.getAll(...missing.map((id) => chunks.doc(id)));
    for (const snap of snaps) {
      if (!snap.exists) continue;
      const data = snap.data() ?? {};
      const value: ChunkText = {
        chunkId: snap.id,
        text: data.text,
        sourceId: data.sourceId,
        location: data.location,
        headingPath: Array.isArray(data.headingPath) ? data.headingPath : [],
      };
      if (textCache.size >= TEXT_CACHE_MAX) {
        const oldest = textCache.keys().next().value;
        if (oldest !== undefined) textCache.delete(oldest);
      }
      textCache.set(`${projectId}/${snap.id}`, value);
      result.set(snap.id, value);
    }
  }
  return result;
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

  const index = await loadProjectIndex(uid, projectId);
  if (index.entries.length === 0) return [];

  const queries: Record<string, ArrayLike<number> | undefined> = queryEmbeddings
    ? { ...queryEmbeddings }
    : { gemini: queryEmbedding, nvidia: queryEmbedding };

  const ranked = rankByProvider(index.entries, queries, { topK, minScore });
  if (ranked.length === 0) return [];

  const texts = await loadChunkTexts(
    uid,
    projectId,
    ranked.map((item) => item.chunkId),
  );

  const results: RetrievedChunk[] = [];
  for (const item of ranked) {
    const chunk = texts.get(item.chunkId);
    if (chunk) results.push({ ...chunk, score: item.cosine });
  }
  return results;
}

const SOURCE_CACHE_MAX = 20;
const sourceChunkCache = new Map<
  string,
  { at: number; chunks: RetrievedChunk[] }
>();

function toChunk(doc: FirebaseFirestore.QueryDocumentSnapshot): RetrievedChunk {
  const data = doc.data();
  return {
    chunkId: doc.id,
    text: data.text,
    sourceId: data.sourceId,
    location: data.location,
    headingPath: Array.isArray(data.headingPath) ? data.headingPath : [],
    score: 1,
  };
}

/**
 * Chunks that can support the given citations. Page citations read only the
 * nearby pages; the equality and `in` filters need no composite index. Other
 * locations need the whole source, which is cached briefly.
 */
export async function getChunksForCitations(
  uid: string,
  projectId: string,
  citations: Citation[],
): Promise<RetrievedChunk[]> {
  const chunks = getAdminDb()
    .collection("users")
    .doc(uid)
    .collection("projects")
    .doc(projectId)
    .collection("chunks");

  const pages = new Map<string, Set<number>>();
  const wholeSources = new Set<string>();
  for (const { sourceId, location } of citations) {
    if (location.kind !== "page") {
      wholeSources.add(sourceId);
      continue;
    }
    const wanted = pages.get(sourceId) ?? new Set<number>();
    for (let offset = -PAGE_TOLERANCE; offset <= PAGE_TOLERANCE; offset += 1) {
      if (location.page + offset > 0) wanted.add(location.page + offset);
    }
    pages.set(sourceId, wanted);
  }

  const loadSource = async (sourceId: string): Promise<RetrievedChunk[]> => {
    const key = `${uid}/${projectId}/${sourceId}`;
    const hit = sourceChunkCache.get(key);
    if (hit && Date.now() - hit.at < INDEX_CACHE_TTL_MS) return hit.chunks;
    const snapshot = await chunks.where("sourceId", "==", sourceId).get();
    const loaded = snapshot.docs.map(toChunk);
    if (sourceChunkCache.size >= SOURCE_CACHE_MAX) {
      const oldest = sourceChunkCache.keys().next().value;
      if (oldest !== undefined) sourceChunkCache.delete(oldest);
    }
    sourceChunkCache.set(key, { at: Date.now(), chunks: loaded });
    return loaded;
  };

  const loadPages = async (
    sourceId: string,
    numbers: number[],
  ): Promise<RetrievedChunk[]> => {
    const snapshot = await chunks
      .where("sourceId", "==", sourceId)
      .where("location.page", "in", numbers)
      .get();
    return snapshot.docs.map(toChunk);
  };

  const loads: Array<Promise<RetrievedChunk[]>> = [...wholeSources].map(loadSource);
  for (const [sourceId, wanted] of pages) {
    if (wholeSources.has(sourceId)) continue;
    const numbers = [...wanted];
    for (let start = 0; start < numbers.length; start += MAX_IN_VALUES) {
      loads.push(loadPages(sourceId, numbers.slice(start, start + MAX_IN_VALUES)));
    }
  }
  return (await Promise.all(loads)).flat();
}
