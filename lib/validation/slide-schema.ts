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

export const MERMAID_TYPES = [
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
] as const;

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

export const STORED_IMAGE_SOURCES = ["upload", "paste", "external"] as const;

/**
 * An image kept in Firebase Storage. Only `storagePath` is persisted; signed
 * read URLs expire, so `displayUrl` is injected per request and stripped
 * before every write.
 */
export const StoredImageSchema = z.object({
  storagePath: z.string().trim().min(1).max(300),
  contentType: z.enum(["image/png", "image/jpeg", "image/webp"]),
  width: z.number().int().positive().max(20000),
  height: z.number().int().positive().max(20000),
  bytes: z.number().int().nonnegative(),
  alt: z.string().trim().max(300).default(""),
  source: z.enum(STORED_IMAGE_SOURCES),
  attribution: z.string().trim().max(400).optional(),
  license: z.string().trim().max(200).optional(),
  sourceUrl: z.string().trim().max(2000).optional(),
  displayUrl: z.string().max(4000).optional(),
});

export type StoredImage = z.infer<typeof StoredImageSchema>;

/**
 * A positioned box on a slide for the free-form PPT Editor. Geometry is a
 * percentage of the 16:9 slide so it scales with the canvas and the .pptx.
 * Boxes only place content that already lives on the slide (title, bullets,
 * columns, table, equation, visual); `text` boxes carry their own bullets.
 */
export const SLIDE_BOX_KINDS = [
  "title",
  "body",
  "left",
  "right",
  "table",
  "equation",
  "visual",
  "text",
] as const;

export const SlideBoxSchema = z.object({
  id: z.string().trim().min(1).max(60),
  kind: z.enum(SLIDE_BOX_KINDS),
  x: z.number().min(0).max(100),
  y: z.number().min(0).max(100),
  w: z.number().min(3).max(100),
  h: z.number().min(3).max(100),
  bullets: z.array(z.string().trim().min(1).max(300)).max(10).optional(),
});

export type SlideBox = z.infer<typeof SlideBoxSchema>;
export type SlideBoxKind = (typeof SLIDE_BOX_KINDS)[number];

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
  mermaidType: z.enum(MERMAID_TYPES).optional(),
  image: SlideImageSchema.optional(),
  storedImage: StoredImageSchema.optional(),
  // Which visual wins when a slide has both an image and a diagram.
  visualPreference: z.enum(["image", "diagram"]).optional(),
  // The visual shown in the slide's one visual slot; the other is never drawn.
  visual: z.object({ activeMode: z.enum(["image", "mermaid"]) }).optional(),
  // True when the pipeline auto-attached a visual. Kept after the teacher
  // removes it so the export safety net does not re-add what they deleted.
  visualAutoFilled: z.boolean().optional(),
  // Present once the teacher edits the slide on the free-form canvas.
  boxes: z.array(SlideBoxSchema).max(16).optional(),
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
  /** Rises with every stored change; sent with saves to detect other tabs. */
  revision?: number;
}

const LAYOUT_ALIASES: Record<string, LayoutType> = {
  title: "Title",
  agenda: "Agenda",
  definition: "Definition",
  conceptdiagram: "ConceptDiagram",
  concept: "ConceptDiagram",
  diagram: "ConceptDiagram",
  flowchart: "ConceptDiagram",
  workedexample: "WorkedExample",
  formulaexample: "WorkedExample",
  formula: "WorkedExample",
  example: "WorkedExample",
  comparisontable: "ComparisonTable",
  comparison: "ComparisonTable",
  twocolumn: "TwoColumn",
  summary: "Summary",
  examqa: "ExamQA",
  examquestion: "ExamQA",
  examquestions: "ExamQA",
  exam: "ExamQA",
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function trimmedString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLength);
}

function stringList(
  value: unknown,
  maxItems: number,
  maxLength: number,
): string[] {
  if (!Array.isArray(value)) return [];

  const result: string[] = [];
  for (const item of value) {
    const text = trimmedString(item, maxLength);
    if (!text) continue;
    result.push(text);
    if (result.length >= maxItems) break;
  }
  return result;
}

function wholeNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.round(value);
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return Math.round(parsed);
  }
  return undefined;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function normalizeLayout(value: unknown): LayoutType {
  if (typeof value !== "string") return "Definition";

  const direct = LAYOUT_TYPES.find(
    (layout) => layout.toLowerCase() === value.trim().toLowerCase(),
  );
  if (direct) return direct;

  const key = value.toLowerCase().replace(/[^a-z0-9]/g, "");
  return LAYOUT_ALIASES[key] ?? "Definition";
}

function normalizeCitation(value: unknown): Citation | null {
  const record = asRecord(value);
  if (!record) return null;

  const sourceId = trimmedString(record.sourceId, 200);
  if (!sourceId) return null;

  const locationRecord = asRecord(record.location);
  if (!locationRecord) return null;

  let location: Citation["location"] | null = null;

  if (locationRecord.kind === "page") {
    const page = wholeNumber(locationRecord.page);
    if (page !== undefined && page > 0) {
      location = { kind: "page", page };
    }
  } else if (locationRecord.kind === "timestamp") {
    const seconds = wholeNumber(locationRecord.seconds);
    if (seconds !== undefined && seconds >= 0) {
      location = { kind: "timestamp", seconds };
    }
  } else if (locationRecord.kind === "url") {
    const url = trimmedString(locationRecord.url, 2000);
    if (url) {
      try {
        new URL(url);
        location = { kind: "url", url };
      } catch {
        // Drop malformed URLs instead of failing the whole deck.
      }
    }
  }

  if (!location) return null;

  const headingPath = stringList(record.headingPath, 4, 200);
  const quoteSnippet = trimmedString(record.quoteSnippet, 500);

  return {
    sourceId,
    location,
    headingPath,
    ...(quoteSnippet ? { quoteSnippet } : {}),
  };
}

function normalizeCitations(value: unknown, maxItems: number): Citation[] {
  if (!Array.isArray(value)) return [];

  const citations: Citation[] = [];
  for (const item of value) {
    const citation = normalizeCitation(item);
    if (!citation) continue;
    citations.push(citation);
    if (citations.length >= maxItems) break;
  }
  return citations;
}

function normalizeImage(value: unknown): SlideImage | undefined {
  const record = asRecord(value);
  if (!record) return undefined;

  const parsed = SlideImageSchema.safeParse({
    url: trimmedString(record.url, 2000),
    proxyUrl: trimmedString(record.proxyUrl, 2000),
    thumbnailUrl:
      trimmedString(record.thumbnailUrl, 2000) ??
      trimmedString(record.url, 2000),
    title: trimmedString(record.title, 200),
    attribution: trimmedString(record.attribution, 400),
    license: trimmedString(record.license, 200),
  });

  return parsed.success ? parsed.data : undefined;
}

function normalizeTable(value: unknown): Slide["table"] | undefined {
  const record = asRecord(value);
  if (!record) return undefined;

  const headers = stringList(record.headers, 6, 100);
  if (headers.length === 0) return undefined;

  let rows: string[][] | undefined;
  if (Array.isArray(record.rows)) {
    rows = record.rows
      .slice(0, 12)
      .map((row) => {
        if (!Array.isArray(row)) return [];
        return row
          .slice(0, 6)
          .map((cell) =>
            typeof cell === "string" ? cell.trim().slice(0, 200) : String(cell ?? "").slice(0, 200),
          )
          .filter(Boolean);
      })
      .filter((row) => row.length > 0);
    if (rows.length === 0) rows = undefined;
  }

  return {
    headers,
    ...(rows ? { rows } : {}),
  };
}

function normalizeMermaidType(
  value: unknown,
  code: string | undefined,
): Slide["mermaidType"] | undefined {
  if (typeof value === "string") {
    const match = MERMAID_TYPES.find(
      (type) => type.toLowerCase() === value.trim().toLowerCase(),
    );
    if (match) return match;
  }

  if (code) {
    const firstToken = code.trim().split(/\s+/)[0]?.toLowerCase();
    if (firstToken === "graph") return "flowchart";
    const match = MERMAID_TYPES.find(
      (type) => type.toLowerCase() === firstToken,
    );
    if (match) return match;
  }

  return undefined;
}

function normalizeSlide(value: unknown, index: number): Slide | null {
  const record = asRecord(value);
  if (!record) return null;

  const id = trimmedString(record.id, 200) ?? `slide-${index + 1}`;
  const order = Math.max(0, wholeNumber(record.order) ?? index);
  const layout = normalizeLayout(record.layout ?? record.layoutType);
  const title = trimmedString(record.title, 200) ?? `Slide ${index + 1}`;
  const subtitle = trimmedString(record.subtitle, 300);
  // Models trained on the outline stage often reuse outline field names
  // (`keyPoints`, `sourceCitations`) instead of the deck names. Accept both so
  // a whole batch is not discarded over a vocabulary slip.
  const bullets = stringList(
    record.bullets ??
      record.bulletPoints ??
      record.bullet_points ??
      record.keyPoints ??
      record.key_points ??
      record.points,
    7,
    200,
  );
  const leftColumn = stringList(record.leftColumn, 7, 300);
  const rightColumn = stringList(record.rightColumn, 7, 300);
  const table = normalizeTable(
    record.table ?? record.comparisonTable ?? record.comparison_table,
  );
  const equation = trimmedString(record.equation, 500);

  const mermaidRecord = asRecord(record.mermaidDiagram);
  const mermaidCode =
    trimmedString(record.mermaidCode, 4000) ??
    trimmedString(record.mermaid, 4000) ??
    trimmedString(mermaidRecord?.code, 4000);
  const mermaidType = normalizeMermaidType(
    record.mermaidType ?? mermaidRecord?.type,
    mermaidCode,
  );

  const image = normalizeImage(record.image);
  const speakerNotes = trimmedString(
    record.speakerNotes ?? record.speaker_notes ?? record.notes,
    4000,
  );
  const suggestedVisual = trimmedString(
    record.suggestedVisual ?? record.suggested_visual ?? record.visual,
    500,
  );
  const citations = normalizeCitations(
    record.citations ?? record.sourceCitations ?? record.source_citations,
    8,
  );
  const estimatedMinutes = clamp(
    wholeNumber(record.estimatedMinutes) ?? 3,
    1,
    30,
  );

  return {
    id,
    order,
    layout,
    title,
    ...(subtitle ? { subtitle } : {}),
    bullets,
    ...(leftColumn.length > 0 ? { leftColumn } : {}),
    ...(rightColumn.length > 0 ? { rightColumn } : {}),
    ...(table ? { table } : {}),
    ...(equation ? { equation } : {}),
    ...(mermaidCode ? { mermaidCode } : {}),
    ...(mermaidType && mermaidCode ? { mermaidType } : {}),
    ...(image ? { image } : {}),
    ...(speakerNotes ? { speakerNotes } : {}),
    ...(suggestedVisual ? { suggestedVisual } : {}),
    citations,
    estimatedMinutes,
  };
}

function normalizeDeckInput(raw: unknown): SlideDeck | null {
  const record = asRecord(raw);
  if (!record || !Array.isArray(record.slides) || record.slides.length === 0) {
    return null;
  }

  const slides: Slide[] = [];
  for (const [index, value] of record.slides.slice(0, 40).entries()) {
    const slide = normalizeSlide(value, index);
    if (slide) slides.push(slide);
  }

  if (slides.length === 0) return null;

  const deckId = trimmedString(record.deckId, 200) ?? "deck-generated";
  const outlineId = trimmedString(record.outlineId, 200) ?? "outline-unknown";
  const title = trimmedString(record.title, 200) ?? "Lecture Deck";
  const subtitle = trimmedString(record.subtitle, 300);

  return {
    deckId,
    outlineId,
    title,
    ...(subtitle ? { subtitle } : {}),
    slides,
  };
}

/**
 * Normalizes the common ways a model drifts from the schema (nulls for
 * optional fields, whitespace, over-limit arrays, invalid citation locations)
 * before strict validation. Structure is still enforced: a response without a
 * non-empty slides array is rejected.
 */
export function repairSlideDeck(raw: unknown): SlideDeck | null {
  const normalized = normalizeDeckInput(raw);
  if (!normalized) return null;

  const parsed = SlideDeckSchema.safeParse(normalized);
  return parsed.success ? parsed.data : null;
}

/**
 * Repairs a single model-generated slide. Accepts either the slide object or a
 * wrapper such as `{ slide: ... }`.
 */
export function repairSlide(raw: unknown, index = 0): Slide | null {
  const record = asRecord(raw);
  if (!record) return null;

  const candidate = asRecord(record.slide) ?? record;
  return normalizeSlide(candidate, index);
}

/**
 * Explains why a model response could not be repaired. Used in the retry
 * prompt and in server-side error messages.
 */
export function slideDeckIssues(raw: unknown): string[] {
  const normalized = normalizeDeckInput(raw);
  if (!normalized) {
    return ["The response must be an object with a non-empty slides array."];
  }

  const parsed = SlideDeckSchema.safeParse(normalized);
  if (parsed.success) return [];

  return parsed.error.issues
    .slice(0, 8)
    .map((issue) => `${issue.path.join(".") || "deck"}: ${issue.message}`);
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
