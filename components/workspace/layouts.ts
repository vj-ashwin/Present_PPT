import type { LayoutType } from "@/lib/validation/outline-schema";
import { LAYOUT_TYPES as SCHEMA_LAYOUT_TYPES } from "@/lib/validation/outline-schema";

/**
 * The fixed layout set shared by the outline editor, slide editor, and
 * preview. Labels are UI copy; `layoutType` values are persisted schema values.
 */
export const LAYOUT_TYPES: LayoutType[] = [...SCHEMA_LAYOUT_TYPES];

export const LAYOUT_LABELS: Record<LayoutType, string> = {
  Title: "Title",
  Definition: "Definition",
  ConceptDiagram: "Concept + Diagram",
  FormulaExample: "Formula + Example",
  ComparisonTable: "Comparison Table",
  Flowchart: "Flowchart",
  Summary: "Summary",
  ExamQA: "Exam Q&A",
};
