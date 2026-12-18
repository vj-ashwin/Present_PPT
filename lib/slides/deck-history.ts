import type { DeckWithMeta, Slide } from "@/lib/validation/slide-schema";

/**
 * Undo/redo for the PPT Editor. Each entry is a whole-deck snapshot taken
 * before an edit. Rapid edits to the same slide (typing) collapse into one
 * step so Undo reverts a burst of typing, not one character.
 */
export interface DeckHistory {
  past: DeckWithMeta[];
  future: DeckWithMeta[];
  lastSlideId: string | null;
  lastPushAt: number;
}

export const HISTORY_LIMIT = 50;
export const COALESCE_WINDOW_MS = 700;

export function emptyHistory(): DeckHistory {
  return { past: [], future: [], lastSlideId: null, lastPushAt: 0 };
}

export function pushHistory(
  history: DeckHistory,
  before: DeckWithMeta,
  slideId: string,
  now = Date.now(),
): DeckHistory {
  const coalesce =
    history.lastSlideId === slideId &&
    now - history.lastPushAt < COALESCE_WINDOW_MS &&
    history.past.length > 0;

  const past = coalesce
    ? history.past
    : [...history.past, before].slice(-HISTORY_LIMIT);

  return { past, future: [], lastSlideId: slideId, lastPushAt: now };
}

export function takeUndo(
  history: DeckHistory,
  current: DeckWithMeta,
): { history: DeckHistory; deck: DeckWithMeta } | null {
  const previous = history.past[history.past.length - 1];
  if (!previous) return null;
  return {
    deck: previous,
    history: {
      past: history.past.slice(0, -1),
      future: [...history.future, current],
      lastSlideId: null,
      lastPushAt: 0,
    },
  };
}

export function takeRedo(
  history: DeckHistory,
  current: DeckWithMeta,
): { history: DeckHistory; deck: DeckWithMeta } | null {
  const next = history.future[history.future.length - 1];
  if (!next) return null;
  return {
    deck: next,
    history: {
      past: [...history.past, current],
      future: history.future.slice(0, -1),
      lastSlideId: null,
      lastPushAt: 0,
    },
  };
}

type ServerOwned = Pick<Slide, "storedImage">;

/**
 * Stored images are written by the server's image route, so a snapshot must
 * not bring back (or drop) an image that was uploaded or removed since.
 */
export function restoreEditableFields(
  snapshot: DeckWithMeta,
  current: DeckWithMeta,
): DeckWithMeta {
  const currentById = new Map<string, ServerOwned>(
    current.slides.map((slide) => [slide.id, { storedImage: slide.storedImage }]),
  );

  return {
    ...snapshot,
    slides: snapshot.slides.map((slide) => {
      const owned = currentById.get(slide.id);
      if (!owned) return slide;
      const { storedImage: _old, ...rest } = slide;
      void _old;
      return owned.storedImage ? { ...rest, storedImage: owned.storedImage } : rest;
    }),
  };
}
