import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DocumentReference } from "firebase-admin/firestore";
import { createFakeFirestore } from "../helpers/fake-firestore";

const hoisted = vi.hoisted(() => ({ getAdminDb: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("firebase-admin/firestore", () => ({
  FieldValue: { serverTimestamp: () => "TS" },
}));
vi.mock("@/lib/firebase/admin", () => ({
  getAdminDb: hoisted.getAdminDb,
  getAdminAuth: vi.fn(),
}));

import {
  activateDeck,
  DeckConflictError,
  updateActiveDeck,
} from "@/lib/projects/deck-store";

const PROJECT = "users/u/projects/p";

function setup(deck: Record<string, unknown>) {
  const fake = createFakeFirestore({ [`${PROJECT}/decks/active`]: deck });
  hoisted.getAdminDb.mockReturnValue(fake.db);
  const ref = fake.db
    .collection("users")
    .doc("u")
    .collection("projects")
    .doc("p") as unknown as DocumentReference;
  return { ...fake, ref };
}

describe("deck revisions", () => {
  beforeEach(() => vi.clearAllMocks());

  it("counts up and keeps the version document in step", async () => {
    const { docs, ref } = setup({ versionId: "v1", revision: 4, slides: [{ id: "a" }] });

    const result = await updateActiveDeck(ref, ({ data }) => ({ ...data, title: "New" }), {
      expectedRevision: 4,
    });

    expect(result.revision).toBe(5);
    expect(docs.get(`${PROJECT}/decks/active`)).toMatchObject({ title: "New", revision: 5 });
    expect(docs.get(`${PROJECT}/decks/v1`)).toMatchObject({ title: "New", revision: 5 });
  });

  it("refuses a save based on an older deck and changes nothing", async () => {
    const { docs, ref } = setup({ versionId: "v1", revision: 5, title: "Theirs", slides: [] });

    const save = updateActiveDeck(ref, ({ data }) => ({ ...data, title: "Mine" }), {
      expectedRevision: 4,
    });

    await expect(save).rejects.toBeInstanceOf(DeckConflictError);
    await expect(save).rejects.toMatchObject({ code: "DECK_CONFLICT", revision: 5 });
    expect(docs.get(`${PROJECT}/decks/active`)?.title).toBe("Theirs");
  });

  it("does not count background upkeep as an edit", async () => {
    const { ref } = setup({ versionId: "v1", revision: 4, slides: [] });
    const result = await updateActiveDeck(ref, ({ data }) => data, { keepRevision: true });
    expect(result.revision).toBe(4);
  });

  it("treats decks saved before revisions existed as revision 0", async () => {
    const { ref } = setup({ versionId: "v1", slides: [] });
    const result = await updateActiveDeck(ref, ({ data }) => data, { expectedRevision: 0 });
    expect(result.revision).toBe(1);
  });

  it("keeps counting when another version becomes active", async () => {
    const { ref } = setup({ versionId: "v2", revision: 9, slides: [] });
    const result = await activateDeck(ref, "v1", { slides: [], revision: 2 });
    expect(result).toMatchObject({ versionId: "v1", revision: 10 });
  });
});
