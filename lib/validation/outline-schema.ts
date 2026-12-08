import { z } from "zod";

const LAYOUT_TYPES = [
  "Title",
  "Definition",
  "ConceptDiagram",
  "FormulaExample",
  "ComparisonTable",
  "Flowchart",
  "Summary",
  "ExamQA",
] as const;

const CitationSchema = z.object({
  sourceId: z.string().trim().min(1),
  location: z.union([
    z.object({ kind: z.literal("page"), page: z.number().int().positive() }),
    z.object({ kind: z.literal("timestamp"), seconds: z.number().int().nonnegative() }),
    z.object({ kind: z.literal("url"), url: z.string().url() }),
  ]),
  headingPath: z.array(z.string().trim().min(1)).default([]),
});

export const SlideOutlineSchema = z.object({
  id: z.string().trim().min(1),
  order: z.number().int().nonnegative(),
  title: z.string().trim().min(1).max(200),
  layoutType: z.enum(LAYOUT_TYPES),
  keyPoints: z.array(z.string().trim().min(1).max(200)).max(5),
  suggestedVisual: z.string().trim().max(500).optional(),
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
      .filter((v) => typeof v === "string" && v.trim())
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
          layoutType: LAYOUT_TYPES.includes(s.layoutType as LayoutType)
            ? s.layoutType
            : "Definition",
          keyPoints: Array.isArray(s.keyPoints)
            ? s.keyPoints.filter((k) => typeof k === "string" && k.trim()).slice(0, 5)
            : [],
          suggestedVisual: typeof s.suggestedVisual === "string" ? s.suggestedVisual : undefined,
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