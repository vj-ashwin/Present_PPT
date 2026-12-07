import { z } from "zod";

const CLASS_LEVELS = ["intro", "intermediate", "advanced", "graduate"] as const;
const APPROACHES = ["theory_first", "problem_first", "mixed"] as const;
const GAP_AREAS = [
  "context",
  "audience",
  "style",
  "exam_focus",
  "notation",
  "depth",
  "examples",
] as const;

/**
 * Optional form fields submit as "" from controlled inputs. Treat that as
 * "not answered" instead of rejecting the whole intake.
 */
function optionalText(max: number, message: string) {
  return z.preprocess(
    (value) =>
      value === null ||
      (typeof value === "string" && value.trim() === "")
        ? undefined
        : value,
    z.string().trim().max(max, message).optional(),
  );
}

function optionalEnum<T extends readonly [string, ...string[]]>(
  values: T,
  message: string,
) {
  return z.preprocess(
    (value) => (value === "" || value === null ? undefined : value),
    z.enum(values, { error: message }).optional(),
  );
}

function optionalWholeNumber(
  min: number,
  max: number,
  message: string,
) {
  return z.preprocess(
    (value) => (value === "" || value === null ? undefined : value),
    z.coerce.number().int(message).min(min, message).max(max, message).optional(),
  );
}

export const GapQuestionSchema = z.object({
  questionId: z.string().trim().min(1).max(300).optional(),
  area: z.enum(GAP_AREAS),
  question: z.string().trim().min(1).max(300),
  why: z.string().trim().min(1).max(300),
  // The prompt asks for 2-5 options. The lower bound is intentionally lenient:
  // a question with no generated options is still answerable in the UI's
  // custom-answer field, and shouldn't block the whole detection response.
  options: z.array(z.string().trim().min(1).max(120)).max(5).default([]),
  sourceEvidence: z.array(z.string().trim().min(1).max(500)).max(10).default([]),
});

export const GapDetectionSchema = z.object({
  questions: z.array(GapQuestionSchema).max(6),
  summary: z.string().trim().max(500).optional(),
});

export const IntakeContextSchema = z.object({
  subject: z
    .string()
    .trim()
    .min(1, "Subject is required.")
    .max(100, "Subject must be under 100 characters."),
  unitOrChapter: optionalText(
    100,
    "Unit/chapter must be under 100 characters.",
  ),
  classLevel: optionalEnum(
    CLASS_LEVELS,
    "Select a valid class level or leave it blank.",
  ),
  durationMinutes: z.coerce
    .number()
    .int("Duration must be a whole number of minutes.")
    .min(5, "Duration must be at least 5 minutes.")
    .max(600, "Duration must be 600 minutes or less."),
  syllabusOrExamBoard: optionalText(
    200,
    "Syllabus/exam board must be under 200 characters.",
  ),
});

export const IntakeAudienceSchema = z.object({
  priorKnowledge: optionalText(
    500,
    "Prior knowledge must be under 500 characters.",
  ),
  weakAreas: optionalText(500, "Weak areas must be under 500 characters."),
  language: optionalText(50, "Language must be under 50 characters."),
});

export const IntakeStyleSchema = z.object({
  approach: optionalEnum(
    APPROACHES,
    "Select a valid pedagogical approach or leave it blank.",
  ),
  showDerivations: z.preprocess(
    (value) => (value === "" || value === null ? undefined : value),
    z.boolean().optional(),
  ),
  workedExamplesCount: optionalWholeNumber(
    0,
    10,
    "Worked examples must be a whole number between 0 and 10.",
  ),
});

export const IntakeExamFocusSchema = z.object({
  marksWeightage: optionalText(
    200,
    "Marks weightage must be under 200 characters.",
  ),
  previousYearQuestions: optionalText(
    500,
    "Previous year questions must be under 500 characters.",
  ),
  frequentlyAskedTopics: optionalText(
    500,
    "Frequently asked topics must be under 500 characters.",
  ),
});

export const GapAnswerSchema = z.object({
  questionId: z.string().trim().min(1).max(300),
  answer: z.string().trim().min(1, "Answer is required.").max(500),
});

export const TeacherIntakeSchema = z.object({
  context: IntakeContextSchema,
  audience: IntakeAudienceSchema.optional(),
  style: IntakeStyleSchema.optional(),
  examFocus: IntakeExamFocusSchema.optional(),
  gapAnswers: z.array(GapAnswerSchema).max(20).optional(),
});

export type TeacherIntake = z.infer<typeof TeacherIntakeSchema>;
export type IntakeContext = z.infer<typeof IntakeContextSchema>;
export type IntakeAudience = z.infer<typeof IntakeAudienceSchema>;
export type IntakeStyle = z.infer<typeof IntakeStyleSchema>;
export type IntakeExamFocus = z.infer<typeof IntakeExamFocusSchema>;
export type GapAnswer = z.infer<typeof GapAnswerSchema>;
export type GapQuestion = z.infer<typeof GapQuestionSchema>;
export type GapDetectionResult = z.infer<typeof GapDetectionSchema>;

export function recommendedSlideCount(durationMinutes: number): number {
  const slidesPerMinute = 15 / 50;
  const raw = Math.round(durationMinutes * slidesPerMinute);
  return Math.max(8, Math.min(raw, 30));
}

export function recommendedSlideCountRange(durationMinutes: number): {
  min: number;
  max: number;
  recommended: number;
} {
  const recommended = recommendedSlideCount(durationMinutes);
  return {
    min: Math.max(8, recommended - 3),
    max: Math.min(30, recommended + 3),
    recommended,
  };
}
