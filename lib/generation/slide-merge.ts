import type { SlideOutline } from "@/lib/validation/outline-schema";

/**
 * Merges a model-generated slide into the existing slide slot. Identity,
 * ordering, teacher-picked visuals, and existing notes survive regeneration;
 * source citations are supplied separately because they must be reconciled
 * against retrieved chunks before they are trusted.
 */
export function mergeRegeneratedSlide(
  original: SlideOutline,
  generated: Omit<SlideOutline, "id" | "order">,
  sourceCitations: SlideOutline["sourceCitations"],
): SlideOutline {
  return {
    ...generated,
    id: original.id,
    order: original.order,
    notes: generated.notes ?? original.notes,
    suggestedVisual: generated.suggestedVisual ?? original.suggestedVisual,
    sourceCitations,
    // Visuals are teacher-owned assets. Regeneration replaces the text, not
    // the image or diagram the teacher already picked.
    image: original.image,
    mermaidDiagram: original.mermaidDiagram,
  };
}
