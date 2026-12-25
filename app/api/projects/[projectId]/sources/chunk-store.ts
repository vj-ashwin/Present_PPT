import "server-only";

import {
  FieldValue,
  type DocumentReference,
  type Query,
} from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase/admin";
import {
  collectQueryReferences,
  deleteReferences,
} from "@/lib/firebase/bulk-delete";
import type { NormalizedChunk } from "@/lib/sources/types";
import type { SourceType } from "@/lib/projects/types";
import { packVectors, vectorsPerPack } from "@/lib/retrieval/pack";
import { type EmbeddedText } from "@/lib/retrieval/embedding";
import { type FilePartMeta } from "./source-fields";

// Chunk documents carry text only (vectors are packed separately), so large
// batches are safe. Independent commits run in parallel so a full textbook does
// not spend minutes in the saving stage.
const CHUNK_WRITE_MAX_DOCS = 200;

const CHUNK_WRITE_CONCURRENCY = 4;

/**
 * Chunk documents carry a 768-number `embedding` array, so a delete also removes
 * one index entry per element. BulkWriter is used instead of WriteBatch slicing
 * because Firestore's limit is bytes of transaction work, not write count.
 */
export async function collectChunkReferences(
  projectRef: DocumentReference,
  sourceId: string,
  partIndex?: number,
): Promise<DocumentReference[]> {
  let query: Query = projectRef
    .collection("chunks")
    .where("sourceId", "==", sourceId);

  if (partIndex !== undefined) {
    query = query.where("partIndex", "==", partIndex);
  }

  // select() with no field list projects only __name__, so legacy inline
  // embeddings are never transferred to the serverless function.
  const chunkRefs = await collectQueryReferences(query.select());

  let packQuery: Query = projectRef
    .collection("embeddings")
    .where("sourceId", "==", sourceId);
  if (partIndex !== undefined) {
    packQuery = packQuery.where("partIndex", "==", partIndex);
  }
  const packRefs = await collectQueryReferences(packQuery.select());

  return [...chunkRefs, ...packRefs];
}

/**
 * Deletes every chunk whose `sourceId` matches, regardless of what the source
 * document claims. A failed multi-part upload can leave partial rows behind
 * while `chunkCount` still reads 0.
 */
export async function deleteSourceChunks(
  projectRef: DocumentReference,
  sourceId: string,
): Promise<void> {
  const references = await collectChunkReferences(projectRef, sourceId);
  await deleteReferences(
    getAdminDb(),
    references,
    `chunks of source ${sourceId}`,
  );
}

export async function deletePartChunks(
  projectRef: DocumentReference,
  sourceId: string,
  partIndex: number,
): Promise<void> {
  const references = await collectChunkReferences(
    projectRef,
    sourceId,
    partIndex,
  );
  await deleteReferences(
    getAdminDb(),
    references,
    `chunks of source ${sourceId} part ${partIndex}`,
  );
}

export async function writeSourceChunks(
  projectRef: DocumentReference,
  sourceId: string,
  sourceType: SourceType,
  chunks: NormalizedChunk[],
  embedded: EmbeddedText[],
  onProgress?: (written: number) => void | Promise<void>,
  part?: FilePartMeta,
  /** Receives every reference before it is written, for cleanup. */
  writtenRefs: DocumentReference[] = [],
): Promise<void> {
  const db = getAdminDb();
  const chunksCollection = projectRef.collection("chunks");
  const packsCollection = projectRef.collection("embeddings");

  if (chunks.length !== embedded.length) {
    throw new Error("Embedding count did not match the parsed chunk count.");
  }

  // Vectors are stored apart from the text, packed into a few documents, so
  // retrieval never reads one document per chunk (see lib/retrieval/pack.ts).
  const rows = chunks.map((chunk, index) => {
    const embedding = embedded[index];
    if (!embedding) {
      throw new Error("Embedding count did not match the parsed chunk count.");
    }
    const ref = chunksCollection.doc();
    writtenRefs.push(ref);
    return { id: ref.id, chunk, embedding };
  });

  const groups: Array<typeof rows> = [];
  for (let start = 0; start < rows.length; start += CHUNK_WRITE_MAX_DOCS) {
    groups.push(rows.slice(start, start + CHUNK_WRITE_MAX_DOCS));
  }

  let written = 0;

  for (let start = 0; start < groups.length; start += CHUNK_WRITE_CONCURRENCY) {
    const round = groups.slice(start, start + CHUNK_WRITE_CONCURRENCY);

    const results = await Promise.allSettled(
      round.map(async (group) => {
        const batch = db.batch();

        for (const { id, chunk, embedding } of group) {
          batch.set(chunksCollection.doc(id), {
            sourceId,
            sourceType,
            text: chunk.text,
            location: chunk.location,
            headingPath: chunk.headingPath,
            packed: true,
            embeddingProvider: embedding.provider,
            embeddingModel: embedding.model,
            embeddingDimensions: embedding.dimensions,
            ...(part
              ? {
                  partIndex: part.partIndex,
                  ...(part.pageOffset !== undefined
                    ? { pageOffset: part.pageOffset }
                    : {}),
                }
              : {}),
            createdAt: FieldValue.serverTimestamp(),
          });
        }

        await batch.commit();
      }),
    );

    const failure = results.find(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    );
    if (failure) {
      throw failure.reason;
    }

    written += round.reduce((total, group) => total + group.length, 0);
    await onProgress?.(written);
  }

  const byModel = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = `${row.embedding.provider}|${row.embedding.model}|${row.embedding.dimensions}`;
    const list = byModel.get(key) ?? [];
    list.push(row);
    byModel.set(key, list);
  }

  const partKey = part?.partIndex ?? 0;
  // Unique per run, so reprocessing never overwrites the packs still in use.
  const runId = chunksCollection.doc().id.slice(0, 8);
  let packNumber = 0;
  for (const list of byModel.values()) {
    const first = list[0].embedding;
    const per = vectorsPerPack(first.dimensions);
    for (let start = 0; start < list.length; start += per) {
      const slice = list.slice(start, start + per);
      const packRef = packsCollection.doc(
        `${sourceId}-p${partKey}-${runId}-${packNumber}`,
      );
      writtenRefs.push(packRef);
      await packRef.set({
        sourceId,
        partIndex: partKey,
        provider: first.provider,
        model: first.model,
        dimensions: first.dimensions,
        count: slice.length,
        chunkIds: slice.map((row) => row.id),
        data: packVectors(slice.map((row) => row.embedding.embedding)),
        createdAt: FieldValue.serverTimestamp(),
      });
      packNumber += 1;
    }
  }
}
