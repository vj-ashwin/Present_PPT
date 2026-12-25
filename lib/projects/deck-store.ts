import "server-only";

import { FieldValue, type DocumentReference } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase/admin";
import { ApiError } from "@/lib/firebase/api-auth";
import type { SlideDeck } from "@/lib/validation/slide-schema";

const ACTIVE_DECK_ID = "active";

export async function loadActiveDeck(
  uid: string,
  projectId: string,
): Promise<SlideDeck | null> {
  const db = getAdminDb();
  const projectRef = db
    .collection("users")
    .doc(uid)
    .collection("projects")
    .doc(projectId);

  const snapshot = await projectRef.collection("decks").doc(ACTIVE_DECK_ID).get();
  if (!snapshot.exists) return null;

  const data = snapshot.data() ?? {};
  const rawSlides = data.slides;

  if (!Array.isArray(rawSlides) || rawSlides.length === 0) {
    return null;
  }

  // Reconstruct the SlideDeck from stored data
  const deck: SlideDeck = {
    deckId: data.deckId ?? "deck-generated",
    outlineId: data.outlineId ?? "outline-unknown",
    title: typeof data.title === "string" ? data.title : "Lecture Deck",
    subtitle: typeof data.subtitle === "string" ? data.subtitle : undefined,
    slides: rawSlides.map((s: unknown, index: number) => {
      const slide = s as Record<string, unknown>;
      return {
        id:
          typeof slide.id === "string" && slide.id.trim()
            ? slide.id
            : `slide-${index + 1}`,
        order:
          typeof slide.order === "number" && Number.isFinite(slide.order)
            ? slide.order
            : index,
        layout: (slide.layout as SlideDeck["slides"][number]["layout"]) ??
          "Definition",
        title:
          typeof slide.title === "string" && slide.title.trim()
            ? slide.title
            : `Slide ${index + 1}`,
        subtitle:
          typeof slide.subtitle === "string" && slide.subtitle.trim()
            ? slide.subtitle
            : undefined,
        bullets: Array.isArray(slide.bullets)
          ? slide.bullets
              .filter(
                (b: unknown) =>
                  typeof b === "string" && b.trim().length > 0,
              )
              .map((b: unknown) => String(b).slice(0, 200))
          : [],
        leftColumn: Array.isArray(slide.leftColumn)
          ? slide.leftColumn
              .filter(
                (b: unknown) =>
                  typeof b === "string" && b.trim().length > 0,
              )
              .map((b: unknown) => String(b).slice(0, 300))
          : undefined,
        rightColumn: Array.isArray(slide.rightColumn)
          ? slide.rightColumn
              .filter(
                (b: unknown) =>
                  typeof b === "string" && b.trim().length > 0,
              )
              .map((b: unknown) => String(b).slice(0, 300))
          : undefined,
        table: slide.table as SlideDeck["slides"][number]["table"],
        equation:
          typeof slide.equation === "string" && slide.equation.trim()
            ? slide.equation
            : undefined,
        mermaidCode:
          typeof slide.mermaidCode === "string" && slide.mermaidCode.trim()
            ? slide.mermaidCode
            : undefined,
        mermaidType: slide.mermaidType as
          | SlideDeck["slides"][number]["mermaidType"]
          | undefined,
        image: slide.image as SlideDeck["slides"][number]["image"],
        // Uploaded images and the chosen visual mode must survive loading, or
        // the export silently falls back to the diagram.
        storedImage: slide.storedImage as SlideDeck["slides"][number]["storedImage"],
        visualPreference: slide.visualPreference as SlideDeck["slides"][number]["visualPreference"],
        visual: slide.visual as SlideDeck["slides"][number]["visual"],
        visualAutoFilled:
          slide.visualAutoFilled === true ? true : undefined,
        boxes: Array.isArray(slide.boxes)
          ? (slide.boxes as SlideDeck["slides"][number]["boxes"])
          : undefined,
        speakerNotes:
          typeof slide.speakerNotes === "string" && slide.speakerNotes.trim()
            ? slide.speakerNotes
            : undefined,
        suggestedVisual:
          typeof slide.suggestedVisual === "string" &&
          slide.suggestedVisual.trim()
            ? slide.suggestedVisual
            : undefined,
        citations: Array.isArray(slide.citations)
          ? slide.citations.map((c: unknown) => c as SlideDeck["slides"][number]["citations"][number])
          : [],
        estimatedMinutes:
          typeof slide.estimatedMinutes === "number" &&
          Number.isFinite(slide.estimatedMinutes)
            ? slide.estimatedMinutes
            : 3,
      };
    }),
  };

  return deck;
}

type DeckData = Record<string, unknown>;

export interface ActiveDeckRecord {
  versionId: string;
  revision: number;
  data: DeckData;
}

/** The deck changed after the caller loaded it. */
export class DeckConflictError extends Error {
  readonly code = "DECK_CONFLICT";

  constructor(readonly revision: number) {
    super(
      "This deck was changed in another tab or window. Reload it, or keep your version.",
    );
    this.name = "DeckConflictError";
  }
}

/** Decks saved before revisions existed count as revision 0. */
export function readRevision(data: DeckData | undefined): number {
  const value = data?.revision;
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : 0;
}

function toRecord(data: DeckData): ActiveDeckRecord {
  return {
    versionId:
      typeof data.versionId === "string" && data.versionId.trim()
        ? data.versionId
        : ACTIVE_DECK_ID,
    revision: readRevision(data),
    data,
  };
}

/** Stored so the version list never has to read whole decks. */
function slideCountOf(data: DeckData): number {
  return Array.isArray(data.slides) ? data.slides.length : 0;
}

/**
 * The only way to change the active deck. The change is applied to the deck as
 * it is inside the transaction, so parallel edits never overwrite each other,
 * and the matching version document stays in step.
 *
 * `expectedRevision` is for callers that replace whole slides from their own
 * copy: a newer stored deck then raises DeckConflictError.
 *
 * `keepRevision` is for upkeep the teacher did not ask for, which must not look
 * like an edit to other open tabs.
 */
export async function updateActiveDeck(
  projectRef: DocumentReference,
  change: (active: ActiveDeckRecord) => DeckData,
  options: { expectedRevision?: number; keepRevision?: boolean } = {},
): Promise<ActiveDeckRecord> {
  const decks = projectRef.collection("decks");
  const activeRef = decks.doc(ACTIVE_DECK_ID);

  return getAdminDb().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(activeRef);
    const data = snapshot.data();
    if (!snapshot.exists || !data || !Array.isArray(data.slides)) {
      throw new ApiError("No active deck found. Generate one first.", 404);
    }
    const active = toRecord(data);
    if (
      options.expectedRevision !== undefined &&
      options.expectedRevision !== active.revision
    ) {
      throw new DeckConflictError(active.revision);
    }

    const revision = active.revision + (options.keepRevision ? 0 : 1);
    const changed = change(active);
    const next = {
      ...changed,
      slideCount: slideCountOf(changed),
      versionId: active.versionId,
      revision,
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (active.versionId !== ACTIVE_DECK_ID) {
      transaction.set(decks.doc(active.versionId), next);
    }
    transaction.set(activeRef, next);
    return { versionId: active.versionId, revision, data: next };
  });
}

/**
 * Makes another deck active. The revision keeps rising, so a tab still holding
 * the previous deck gets a conflict instead of overwriting the new one.
 */
export async function activateDeck(
  projectRef: DocumentReference,
  versionId: string,
  deck: DeckData,
  options: { createVersion?: boolean } = {},
): Promise<ActiveDeckRecord> {
  const decks = projectRef.collection("decks");
  const activeRef = decks.doc(ACTIVE_DECK_ID);

  return getAdminDb().runTransaction(async (transaction) => {
    const snapshot = await transaction.get(activeRef);
    const revision = readRevision(snapshot.data()) + 1;
    const next = {
      ...deck,
      slideCount: slideCountOf(deck),
      versionId,
      revision,
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (options.createVersion) transaction.set(decks.doc(versionId), next);
    transaction.set(activeRef, next);
    return { versionId, revision, data: next };
  });
}
