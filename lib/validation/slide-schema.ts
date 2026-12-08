import { z } from "zod";

export const LAYOUT_TYPES = [
  "Title",
  "Agenda",
  "Definition",
  "ConceptDiagram",
  "WorkedExample",
  "ComparisonTable",
  "TwoColumn",
  "Summary",
  "ExamQA",
] as const;

export type LayoutType = (typeof LAYOUT_TYPES)[number];

export const LAYOUT_LABELS: Record<LayoutType, string> = {
  Title: "Title",
  Agenda: "Agenda",
  Definition: "Definition",
  ConceptDiagram: "Concept + Diagram",
  WorkedExample: "Worked Example",
  ComparisonTable: "Comparison Table",
  TwoColumn: "Two-Column",
  Summary: "Summary",
  ExamQA: "Exam Q&A",
};

export const CitationSchema = z.object({
  sourceId: z.string().trim().min(1),
  location: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("page"), page: z.number().int().positive() }),
    z.object({ kind: z.literal("timestamp"), seconds: z.number().int().nonnegative() }),
    z.object({ kind: z.literal("url"), url: z.string().url() }),
  ]),
  headingPath: z.array(z.string().trim().min(1)).max(4).default([]),
  quoteSnippet: z.string().trim().max(500).optional(),
});

export type Citation = z.infer<typeof CitationSchema>;

export const SlideImageSchema = z.object({
  url: z.string().url(),
  proxyUrl: z.string().url().optional(),
  thumbnailUrl: z.string().url(),
  title: z.string().trim().min(1).max(200),
  attribution: z.string().trim().min(1).max(400),
  license: z.string().trim().min(1).max(200),
});

export type SlideImage = z.infer<typeof SlideImageSchema>;

export const SlideSchema = z.object({
  id: z.string().trim().min(1),
  order: z.number().int().nonnegative(),
  layout: z.enum(LAYOUT_TYPES),
  title: z.string().trim().min(1).max(200),
  subtitle: z.string().trim().max(300).optional(),
  bullets: z.array(z.string().trim().min(1).max(200)).max(7).default([]),
  leftColumn: z.array(z.string().trim().min(1).max(300)).max(7).optional(),
  rightColumn: z.array(z.string().trim().min(1).max(300)).max(7).optional(),
  table: z
    .object({
      headers: z.array(z.string().trim().min(1).max(100)).max(6),
      rows: z
        .array(z.array(z.string().trim().max(200)).max(6))
        .max(12)
        .optional(),
    })
    .optional(),
  equation: z.string().trim().max(500).optional(),
  mermaidCode: z.string().trim().max(4000).optional(),
  mermaidType: z
    .enum([
      "flowchart",
      "sequenceDiagram",
      "mindmap",
      "stateDiagram-v2",
      "timeline",
      "classDiagram",
      "erDiagram",
      "pie",
      "quadrantChart",
      "journey",
      "gitGraph",
      "C4Context",
      "C4Container",
      "C4Component",
      "C4Deployment",
    ])
    .optional(),
  image: SlideImageSchema.optional(),
  speakerNotes: z.string().trim().max(4000).optional(),
  suggestedVisual: z.string().trim().max(500).optional(),
  citations: z.array(CitationSchema).max(8).default([]),
  estimatedMinutes: z.number().int().positive().max(30).default(3),
});

export type Slide = z.infer<typeof SlideSchema>;

export const SlideDeckSchema = z.object({
  deckId: z.string().trim().min(1),
  outlineId: z.string().trim().min(1),
  title: z.string().trim().min(1).max(200),
  subtitle: z.string().trim().max(300).optional(),
  slides: z.array(SlideSchema).min(1).max(40),
});

export type SlideDeck = z.infer<typeof SlideDeckSchema>;

export const SlideDeckVersionSchema = z.object({
  versionId: z.string().trim().min(1),
  deck: SlideDeckSchema,
  createdAt: z.string().datetime(),
  generationProvider: z.string().optional(),
  generationModel: z.string().optional(),
});

export type SlideDeckVersion = z.infer<typeof SlideDeckVersionSchema>;

export interface DeckWithMeta extends SlideDeck {
  versionId: string;
  createdAt: string;
  generationProvider?: string | null;
  generationModel?: string | null;
  slideCount: number;
}

export const SlideDeckRepairSchema = SlideDeckSchema.transform((deck) => ({
  ...deck,
  slides: deck.slides.map((slide) => ({
    ...slide,
    title: slide.title.trim(),
    subtitle: slide.subtitle?.trim(),
    bullets: slide.bullets.map((b) => b.trim()).filter(Boolean),
    leftColumn: slide.leftColumn?.map((b) => b.trim()).filter(Boolean),
    rightColumn: slide.rightColumn?.map((b) => b.trim()).filter(Boolean),
    table: slide.table
      ? {
          headers: slide.table.headers.map((h) => h.trim()).filter(Boolean),
          rows: slide.table.rows?.map((row) =>
            row.map((c) => c.trim()).filter(Boolean),
          ),
        }
      : undefined,
    equation: slide.equation?.trim(),
    mermaidCode: slide.mermaidCode?.trim(),
    speakerNotes: slide.speakerNotes?.trim(),
    suggestedVisual: slide.suggestedVisual?.trim(),
    citations: slide.citations.filter(
      (c) => c.sourceId.trim() && c.location && c.headingPath.every((h) => h.trim()),
    ),
  })),
}));

export function repairSlideDeck(raw: unknown): SlideDeck | null {
  const parsed = SlideDeckSchema.safeParse(raw);
  if (parsed.success) return parsed.data;

  const repaired = SlideDeckRepairSchema.safeParse(raw);
  return repaired.success ? repaired.data : null;
}

export function slideDeckSignature(deck: SlideDeck): string {
  return JSON.stringify({
    deckId: deck.deckId,
    outlineId: deck.outlineId,
    title: deck.title,
    subtitle: deck.subtitle ?? null,
    slides: deck.slides.map((s) => ({
      id: s.id,
      order: s.order,
      layout: s.layout,
      title: s.title,
      subtitle: s.subtitle ?? null,
      bullets: s.bullets,
      leftColumn: s.leftColumn ?? null,
      rightColumn: s.rightColumn ?? null,
      table: s.table ?? null,
      equation: s.equation ?? null,
      mermaidCode: s.mermaidCode ?? null,
      mermaidType: s.mermaidType ?? null,
      image: s.image ? { url: s.image.url, title: s.image.title } : null,
      speakerNotes: s.speakerNotes ?? null,
      citations: s.citations,
      estimatedMinutes: s.estimatedMinutes,
    })),
  });
}