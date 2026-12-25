import type { DeckWithMeta, Slide } from "@/lib/validation/slide-schema";

export interface SavedSnapshot {
  versionId: string | null;
  signature: string;
}

function slideEditSignature(slide: Slide): unknown {
  return {
    id: slide.id,
    order: slide.order,
    layout: slide.layout,
    title: slide.title,
    subtitle: slide.subtitle ?? null,
    bullets: slide.bullets,
    leftColumn: slide.leftColumn ?? null,
    rightColumn: slide.rightColumn ?? null,
    table: slide.table ?? null,
    equation: slide.equation ?? null,
    mermaidCode: slide.mermaidCode ?? null,
    mermaidType: slide.mermaidType ?? null,
    image: slide.image ?? null,
    storedImage: slide.storedImage
      ? { ...slide.storedImage, displayUrl: undefined }
      : null,
    visualPreference: slide.visualPreference ?? null,
    visual: slide.visual?.activeMode ?? null,
    speakerNotes: slide.speakerNotes ?? null,
    boxes: slide.boxes ?? null,
    citations: slide.citations,
    estimatedMinutes: slide.estimatedMinutes,
  };
}

export function deckKey(deck: DeckWithMeta | null): string {
  return deck ? `${deck.versionId}:${deck.revision ?? 0}` : "";
}

export function deckEditSignature(deck: DeckWithMeta | null): string {
  if (!deck) return "";
  return JSON.stringify({
    versionId: deck.versionId,
    title: deck.title,
    subtitle: deck.subtitle ?? null,
    slides: deck.slides.map(slideEditSignature),
  });
}
