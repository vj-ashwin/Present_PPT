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

// Older decks stored human-readable layout names ("Concept + Diagram",
// "Formula + Example", ...) before the enum was tightened. Loading them must
// keep working, so map the legacy labels onto the current set instead of
// rejecting an otherwise valid saved outline.
const LAYOUT_ALIASES: Record<string, LayoutType> = {
  title: "Title",
  agenda: "Agenda",
  definition: "Definition",
  "concept diagram": "ConceptDiagram",
  "concept + diagram": "ConceptDiagram",
  "concept and diagram": "ConceptDiagram",
  conceptdiagram: "ConceptDiagram",
  diagram: "ConceptDiagram",
  flowchart: "ConceptDiagram",
  "formula + example": "WorkedExample",
  "formula and example": "WorkedExample",
  "formula example": "WorkedExample",
  formulaexample: "WorkedExample",
  "worked example": "WorkedExample",
  workedexample: "WorkedExample",
  "comparison table": "ComparisonTable",
  comparisontable: "ComparisonTable",
  "two column": "TwoColumn",
  "two-column": "TwoColumn",
  twocolumn: "TwoColumn",
  summary: "Summary",
  "exam q&a": "ExamQA",
  "exam q and a": "ExamQA",
  "exam qa": "ExamQA",
  examqa: "ExamQA",
};

function normalizeLayoutType(value: unknown): LayoutType {
  if (typeof value !== "string") return "Definition";
  const direct = value.trim();
  if ((LAYOUT_TYPES as readonly string[]).includes(direct)) {
    return direct as LayoutType;
  }
  return LAYOUT_ALIASES[direct.toLowerCase()] ?? "Definition";
}

const CitationSchema = z.object({
  sourceId: z.string().trim().min(1),
  location: z.union([
    z.object({ kind: z.literal("page"), page: z.number().int().positive() }),
    z.object({ kind: z.literal("timestamp"), seconds: z.number().int().nonnegative() }),
    z.object({ kind: z.literal("url"), url: z.string().url() }),
  ]),
  headingPath: z.array(z.string().trim().min(1)).default([]),
});

const MermaidDiagramSchema = z.object({
  type: z.enum([
    "flowchart",
    "sequenceDiagram",
    "classDiagram",
    "stateDiagram-v2",
    "mindmap",
    "timeline",
    "pie",
    "quadrantChart",
    "erDiagram",
    "journey",
    "gitGraph",
    "C4Context",
    "C4Container",
    "C4Component",
    "C4Deployment",
  ]),
  code: z.string().trim().min(1),
  caption: z.string().trim().max(200).optional(),
});

const IMAGE_SOURCES = [
  "wikimedia",
  "wikipedia",
  "pexels",
  "pixabay",
  "external",
] as const;

export const WikimediaImageSchema = z.object({
  title: z.string().trim().min(1),
  url: z.string().url(),
  thumbnailUrl: z.string().url(),
  // Dimensions are optional: pasted external URLs and provider payloads do not
  // always expose intrinsic size before the browser loads the image.
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  license: z.string().trim().min(1),
  licenseUrl: z.string().url().optional(),
  attribution: z.string().trim().min(1),
  author: z.string().trim().optional(),
  description: z.string().trim().optional(),
  pageId: z.number().int().optional(),
  source: z.enum(IMAGE_SOURCES).optional(),
});

export const SlideOutlineSchema = z.object({
  id: z.string().trim().min(1),
  order: z.number().int().nonnegative(),
  title: z.string().trim().min(1).max(200),
  layoutType: z.enum(LAYOUT_TYPES),
  keyPoints: z.array(z.string().trim().min(1).max(200)).max(5),
  // Speaker notes carry explanations that do not fit the ~40-word slide face.
  notes: z.string().trim().max(4000).optional(),
  suggestedVisual: z.string().trim().max(500).optional(),
  mermaidDiagram: MermaidDiagramSchema.optional(),
  image: WikimediaImageSchema.optional(),
  sourceCitations: z.array(CitationSchema).max(6).default([]),
  estimatedMinutes: z.number().int().positive().max(30).default(3),
});

export const OutlineSchema = z.object({
  title: z.string().trim().min(1).max(200),
  learningObjectives: z.array(z.string().trim().min(1).max(300)).max(5).default([]),
  slides: z.array(SlideOutlineSchema).min(1).max(30),
});

export type SlideOutline = z.infer<typeof SlideOutlineSchema>;
export type Outline = z.infer<typeof OutlineSchema>;
export type LayoutType = (typeof LAYOUT_TYPES)[number];
export type Citation = z.infer<typeof CitationSchema>;
export type MermaidDiagram = z.infer<typeof MermaidDiagramSchema>;
export type WikimediaImage = z.infer<typeof WikimediaImageSchema>;
export type ImageSource = (typeof IMAGE_SOURCES)[number];

/**
 * Validates and repairs a raw outline object from the LLM.
 * Returns the parsed outline on success, or throws with validation details.
 */
export function validateOutline(raw: unknown): Outline {
  const parsed = OutlineSchema.safeParse(raw);
  if (parsed.success) {
    return parsed.data;
  }

  // Collect detailed error messages for the LLM repair prompt
  const details = parsed.error.issues
    .map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
    .join("; ");
  throw new Error(`Outline validation failed: ${details}`);
}

/**
 * Attempts to auto-repair common LLM JSON issues (missing required fields,
 * wrong types, extra properties) before validation.
 */
export function repairOutline(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw;

  const obj = raw as Record<string, unknown>;

  // Ensure title
  if (!obj.title || typeof obj.title !== "string") {
    obj.title = "Lecture Outline";
  }

  // Ensure learningObjectives array
  if (!Array.isArray(obj.learningObjectives)) {
    obj.learningObjectives = [];
  } else {
    obj.learningObjectives = obj.learningObjectives
      .filter((v): v is string => typeof v === "string" && Boolean(v.trim()))
      .map((v) => v.replace(/^[\s:;•*\-–—]+/, "").trim())
      .filter(Boolean)
      .slice(0, 5);
  }

  // Ensure slides array
  if (!Array.isArray(obj.slides)) {
    obj.slides = [];
  } else {
    obj.slides = obj.slides
      .filter((s) => s && typeof s === "object")
      .map((slide, index) => {
        const s = slide as Record<string, unknown>;
        return {
          id: typeof s.id === "string" && s.id.trim() ? s.id : `slide-${index + 1}-${Date.now().toString(36).slice(-4)}`,
          order: typeof s.order === "number" && Number.isFinite(s.order) ? s.order : index,
          title: typeof s.title === "string" && s.title.trim() ? s.title : `Slide ${index + 1}`,
          layoutType: normalizeLayoutType(s.layoutType),
          keyPoints: Array.isArray(s.keyPoints)
            ? s.keyPoints.filter((k) => typeof k === "string" && k.trim()).slice(0, 5)
            : [],
          notes: typeof s.notes === "string" && s.notes.trim() ? s.notes.trim() : undefined,
          suggestedVisual: typeof s.suggestedVisual === "string" ? s.suggestedVisual : undefined,
          mermaidDiagram: s.mermaidDiagram && typeof s.mermaidDiagram === "object" ? s.mermaidDiagram : undefined,
          image: s.image && typeof s.image === "object" ? s.image : undefined,
          sourceCitations: Array.isArray(s.sourceCitations)
            ? s.sourceCitations
                .filter((c) => c && typeof c === "object")
                .map((c) => {
                  const citation = c as Record<string, unknown>;
                  return {
                    sourceId: typeof citation.sourceId === "string" && citation.sourceId.trim() ? citation.sourceId : "",
                    location: citation.location && typeof citation.location === "object" ? citation.location : { kind: "page", page: 1 },
                    headingPath: Array.isArray(citation.headingPath)
                      ? citation.headingPath.filter((h) => typeof h === "string" && h.trim())
                      : [],
                  };
                })
                .filter((c) => c.sourceId)
                .slice(0, 6)
            : [],
          estimatedMinutes:
            typeof s.estimatedMinutes === "number" &&
            Number.isFinite(s.estimatedMinutes) &&
            s.estimatedMinutes > 0 &&
            s.estimatedMinutes <= 30
              ? Math.round(s.estimatedMinutes)
              : 3,
        };
      })
      .slice(0, 30);
  }

  return obj;
}