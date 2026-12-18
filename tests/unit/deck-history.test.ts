import { describe, expect, it } from "vitest";
import {
  COALESCE_WINDOW_MS,
  emptyHistory,
  pushHistory,
  restoreEditableFields,
  takeRedo,
  takeUndo,
} from "@/lib/slides/deck-history";
import type { DeckWithMeta, Slide } from "@/lib/validation/slide-schema";

function deck(title: string, storedImage?: Slide["storedImage"]): DeckWithMeta {
  return {
    deckId: "d",
    versionId: "v1",
    title: "Deck",
    slides: [
      {
        id: "s1",
        order: 0,
        layout: "Definition",
        title,
        bullets: ["a"],
        citations: [],
        estimatedMinutes: 3,
        ...(storedImage ? { storedImage } : {}),
      },
    ],
  } as unknown as DeckWithMeta;
}

describe("deck history", () => {
  it("undoes and redoes whole-deck snapshots", () => {
    const v1 = deck("one");
    const v2 = deck("two");
    let history = pushHistory(emptyHistory(), v1, "s1", 0);

    const undo = takeUndo(history, v2)!;
    expect(undo.deck.slides[0].title).toBe("one");
    history = undo.history;
    expect(history.future).toHaveLength(1);

    const redo = takeRedo(history, v1)!;
    expect(redo.deck.slides[0].title).toBe("two");
  });

  it("collapses rapid edits to one slide into a single step", () => {
    let history = pushHistory(emptyHistory(), deck("a"), "s1", 0);
    history = pushHistory(history, deck("ab"), "s1", COALESCE_WINDOW_MS - 1);
    history = pushHistory(history, deck("abc"), "s1", COALESCE_WINDOW_MS - 2);
    expect(history.past).toHaveLength(1);
    expect(history.past[0].slides[0].title).toBe("a");

    history = pushHistory(history, deck("abcd"), "s1", COALESCE_WINDOW_MS * 5);
    expect(history.past).toHaveLength(2);
  });

  it("a new edit clears the redo stack", () => {
    let history = pushHistory(emptyHistory(), deck("a"), "s1", 0);
    history = takeUndo(history, deck("b"))!.history;
    expect(history.future).toHaveLength(1);
    history = pushHistory(history, deck("c"), "s1", 5000);
    expect(history.future).toHaveLength(0);
  });

  it("returns null when there is nothing to undo or redo", () => {
    expect(takeUndo(emptyHistory(), deck("x"))).toBeNull();
    expect(takeRedo(emptyHistory(), deck("x"))).toBeNull();
  });

  it("never rewinds a server-managed uploaded image", () => {
    const image = {
      storagePath: "projects/p/slides/s1/a.png",
      contentType: "image/png",
      width: 1,
      height: 1,
      bytes: 1,
      alt: "",
      source: "upload",
    } as Slide["storedImage"];
    const snapshot = deck("old");
    const current = deck("new", image);
    const restored = restoreEditableFields(snapshot, current);
    expect(restored.slides[0].title).toBe("old");
    expect(restored.slides[0].storedImage?.storagePath).toBe(image!.storagePath);

    const removed = restoreEditableFields(deck("old", image), deck("new"));
    expect(removed.slides[0].storedImage).toBeUndefined();
  });
});
