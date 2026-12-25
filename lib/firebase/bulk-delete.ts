import "server-only";

import {
  FieldPath,
  type DocumentReference,
  type Firestore,
  type Query,
  type QueryDocumentSnapshot,
} from "firebase-admin/firestore";

/**
 * Firestore rejects a commit above 500 writes *or* ~10 MiB. The byte limit is
 * not about the request payload: deleting a document must also remove its index
 * entries, and a 768-dimension `number[]` embedding produces one single-field
 * index entry per element. A 100-document delete batch therefore removes ~77k
 * index entries and trips the transaction budget, which is why `WriteBatch`
 * slicing by operation count was never safe.
 *
 * BulkWriter commits at most 20 writes per batch (verified in
 * @google-cloud/firestore bulk-writer.js, MAX_BATCH_SIZE) and applies its own
 * throttling and backoff, so it keeps each commit well inside the byte budget.
 */
export const MAX_DELETE_ATTEMPTS = 5;

/** Pages of document references read at once; each page is a name-only read. */
export const DELETE_QUERY_PAGE_SIZE = 200;

// gRPC status codes worth retrying: DEADLINE_EXCEEDED, RESOURCE_EXHAUSTED,
// ABORTED, INTERNAL, UNAVAILABLE. INVALID_ARGUMENT (3) is permanent.
const TRANSIENT_STATUS_CODES = new Set([4, 8, 10, 13, 14]);

export type DeleteFailure = {
  path: string;
  code?: number;
  message: string;
};

export class BulkDeleteError extends Error {
  constructor(
    readonly label: string,
    readonly failures: DeleteFailure[],
  ) {
    super(`${failures.length} document(s) could not be deleted from ${label}.`);
    this.name = "BulkDeleteError";
  }
}

/**
 * Reads every document reference matching a query without downloading document
 * bodies, one page at a time. Callers pass `select()` (which projects only
 * `__name__` in this SDK) so large embedding arrays never reach the serverless
 * function.
 */
export async function collectQueryReferences(
  query: Query,
): Promise<DocumentReference[]> {
  const references: DocumentReference[] = [];
  let cursor: QueryDocumentSnapshot | undefined;

  for (;;) {
    let page = query
      .orderBy(FieldPath.documentId())
      .limit(DELETE_QUERY_PAGE_SIZE);
    if (cursor) {
      page = page.startAfter(cursor);
    }

    const snapshot = await page.get();
    references.push(...snapshot.docs.map((document) => document.ref));

    if (snapshot.docs.length < DELETE_QUERY_PAGE_SIZE) {
      return references;
    }

    cursor = snapshot.docs[snapshot.docs.length - 1];
  }
}

/**
 * Deletes references through BulkWriter and waits for every operation to
 * settle. Transient failures are retried by BulkWriter up to
 * MAX_DELETE_ATTEMPTS; permanent failures (including an oversized commit) are
 * surfaced as a BulkDeleteError so the caller can keep the parent document in
 * place and let the user retry.
 */
export async function deleteReferences(
  db: Firestore,
  references: DocumentReference[],
  label: string,
): Promise<void> {
  if (references.length === 0) return;

  const startedAt = Date.now();
  let retries = 0;

  const writer = db.bulkWriter();
  writer.onWriteError((error) => {
    if (!TRANSIENT_STATUS_CODES.has(error.code)) {
      return false;
    }
    if (error.failedAttempts >= MAX_DELETE_ATTEMPTS) {
      return false;
    }
    retries += 1;
    return true;
  });

  // BulkWriter holds back a batch of fewer than 20 writes until it is closed, so
  // waiting for the deletes before closing would never finish.
  const settled = Promise.allSettled(
    references.map((reference) => writer.delete(reference)),
  );
  await writer.close();
  const results = await settled;

  const failures: DeleteFailure[] = [];
  results.forEach((result, index) => {
    if (result.status === "fulfilled") return;

    const reason = result.reason as { code?: unknown; message?: unknown };
    failures.push({
      path: references[index]?.path ?? "unknown",
      code: typeof reason?.code === "number" ? reason.code : undefined,
      message:
        typeof reason?.message === "string"
          ? reason.message
          : String(reason),
    });
  });

  // Documents per commit are owned by BulkWriter (max 20), so log the outcome
  // rather than a batch size that this module does not control.
  console.info("[firestore] bulk delete finished", {
    label,
    documents: references.length,
    retries,
    failed: failures.length,
    elapsedMs: Date.now() - startedAt,
  });

  if (failures.length > 0) {
    throw new BulkDeleteError(label, failures);
  }
}
