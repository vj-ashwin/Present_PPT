import { describe, expect, it, vi } from "vitest";
import type { DocumentReference, Firestore } from "firebase-admin/firestore";

vi.mock("server-only", () => ({}));

import { deleteReferences } from "@/lib/firebase/bulk-delete";

describe("deleteReferences", () => {
  it("finishes a batch that is only sent when the writer closes", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const waiting: Array<() => void> = [];
    const db = {
      bulkWriter: () => ({
        onWriteError: () => undefined,
        delete: () => new Promise<void>((resolve) => waiting.push(resolve)),
        close: async () => waiting.forEach((send) => send()),
      }),
    } as unknown as Firestore;
    const references = [{ path: "a" }, { path: "b" }] as DocumentReference[];

    await expect(deleteReferences(db, references, "test")).resolves.toBeUndefined();
    expect(waiting).toHaveLength(2);
  }, 2000);
});
