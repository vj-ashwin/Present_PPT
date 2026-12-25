import { describe, expect, it, vi } from "vitest";
import { createFakeFirestore } from "../helpers/fake-firestore";

const hoisted = vi.hoisted(() => ({ getAdminDb: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/firebase/admin", () => ({
  getAdminDb: hoisted.getAdminDb,
  getAdminAuth: vi.fn(),
}));

import { getChunksForCitations } from "@/lib/retrieval/vector";

describe("getChunksForCitations", () => {
  it("reads only pages near the citation, not the whole source", async () => {
    const pages = Object.fromEntries(
      Array.from({ length: 200 }, (_, index) => [
        `users/u/projects/p/chunks/c${index + 1}`,
        {
          sourceId: "book",
          text: `Page ${index + 1}`,
          location: { kind: "page", page: index + 1 },
          headingPath: [],
        },
      ]),
    );
    const { db } = createFakeFirestore(pages);
    hoisted.getAdminDb.mockReturnValue(db);

    const chunks = await getChunksForCitations("u", "p", [
      { sourceId: "book", location: { kind: "page", page: 50 }, headingPath: [] },
    ]);

    expect(chunks.map((chunk) => chunk.chunkId)).toContain("c50");
    expect(chunks.length).toBeLessThan(12);
  });
});
