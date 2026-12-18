import "server-only";

import { getAdminDb } from "@/lib/firebase/admin";
import type { SlideDeck } from "@/lib/validation/slide-schema";

const ACTIVE_DECK_ID = "active";

async function toIsoString(value: unknown): Promise<string | null> {
  if (!value || typeof value !== "object" || !("toDate" in value)) {
    return null;
  }
  const toDate = (value as { toDate?: unknown }).toDate;
  if (typeof toDate === "function") {
    return (toDate as () => Date).call(value).toISOString();
  }
  return null;
}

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
