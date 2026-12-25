import { OutlineSchema, type Outline } from "@/lib/validation/outline-schema";
import { SlideDeckSchema, type DeckWithMeta } from "@/lib/validation/slide-schema";

export type CenterTab = "intake" | "outline" | "slides";

export const CENTER_TABS: Array<{ id: CenterTab; label: string; step: number }> = [
  { id: "intake", label: "Intake", step: 1 },
  { id: "outline", label: "Outline", step: 2 },
  { id: "slides", label: "Slides", step: 3 },
];

export interface OutlineWithMeta extends Outline {
  id: string;
  approved: boolean;
  createdAt: string;
  generationProvider?: string | null;
  generationModel?: string | null;
}

export interface HistoryEntry {
  id: string;
  title: string;
  slideCount: number;
  approved: boolean;
  createdAt: string;
  generationProvider?: string | null;
  generationModel?: string | null;
}

export interface DeckEntry {
  versionId: string;
  title: string;
  slideCount: number;
  createdAt: string;
  generationProvider?: string | null;
  generationModel?: string | null;
}

/**
 * The API returns the outline data plus version metadata (`id`, `approved`,
 * timestamps). Keep that metadata alongside the validated outline instead of
 * casting the raw response, so a malformed payload fails visibly.
 */
export function toOutlineWithMeta(raw: unknown): OutlineWithMeta | null {
  const parsed = OutlineSchema.safeParse(raw);
  if (!parsed.success) return null;

  const record = (raw ?? {}) as Record<string, unknown>;

  return {
    ...parsed.data,
    id: typeof record.id === "string" ? record.id : "",
    approved: record.approved === true,
    createdAt: typeof record.createdAt === "string" ? record.createdAt : "",
    generationProvider:
      typeof record.generationProvider === "string"
        ? record.generationProvider
        : null,
    generationModel:
      typeof record.generationModel === "string"
        ? record.generationModel
        : null,
  };
}

export function toDeckWithMeta(raw: unknown): DeckWithMeta | null {
  const parsed = SlideDeckSchema.safeParse(raw);
  if (!parsed.success) return null;

  const record = (raw ?? {}) as Record<string, unknown>;

  return {
    ...parsed.data,
    versionId: typeof record.versionId === "string" ? record.versionId : "",
    createdAt: typeof record.createdAt === "string" ? record.createdAt : "",
    generationProvider:
      typeof record.generationProvider === "string"
        ? record.generationProvider
        : null,
    generationModel:
      typeof record.generationModel === "string"
        ? record.generationModel
        : null,
    slideCount: Array.isArray(record.slides) ? record.slides.length : 0,
    revision: typeof record.revision === "number" ? record.revision : 0,
  };
}
