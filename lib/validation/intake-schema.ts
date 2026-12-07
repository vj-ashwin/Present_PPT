import { z } from "zod";

const GapQuestionSchema = z.object({
  questionId: z.string().optional(),
  area: z.enum([
    "context",
    "audience",
    "style",
    "exam_focus",
    "notation",
    "depth",
    "examples",
  ]),
  question: z.string().min(1).max(300),
  why: z.string().min(1).max(300),
  options: z.array(z.string().min(1).max(120)).min(2).max(5),
  sourceEvidence: z.array(z.string()).min(1),
});

export const IntakeContextSchema = z.object({
  subject: z
    .string()
    .trim()
    .min(1, "Subject is required.")
    .max(100, "Subject must be under 100 characters."),
  unitOrChapter: z
    .string()
    .trim()
    .max(100, "Unit/chapter must be under 100 characters.")
    .optional(),
  classLevel: z
    .enum(["intro", "intermediate", "advanced", "graduate"])
    .optional(),
  durationMinutes: z.coerce
    .number()
    .int("Duration must be a whole number of minutes.")
    .min(5, "Duration must be at least 5 minutes.")
    .max(600, "Duration must be 600 minutes or less."),
  syllabusOrExamBoard: z
    .string()
    .trim()
    .max(200, "Syllabus/exam board must be under 200 characters.")
    .optional(),
});

export const IntakeAudienceSchema = z.object({
  priorKnowledge: z
    .string()
    .trim()
    .max(500, "Prior knowledge must be under 500 characters.")
    .optional(),
  weakAreas: z
    .string()
    .trim()
    .max(500, "Weak areas must be under 500 characters.")
    .optional(),
  language: z
    .string()
    .trim()
    .max(50, "Language must be under 50 characters.")
    .optional(),
});

export const IntakeStyleSchema = z.object({
  approach: z
    .enum(["theory_first", "problem_first", "mixed"])
    .optional(),
  showDerivations: z.boolean().optional(),
  workedExamplesCount: z.coerce
    .number()
    .int("Worked examples must be a whole number.")
    .min(0, "Worked examples cannot be negative.")
    .max(10, "Worked examples cannot exceed 10.")
    .optional(),
});

export const IntakeExamFocusSchema = z.object({
  marksWeightage: z
    .string()
    .trim()
    .max(200, "Marks weightage must be under 200 characters.")
    .optional(),
  previousYearQuestions: z
    .string()
    .trim()
    .max(500, "Previous year questions must be under 500 characters.")
    .optional(),
  frequentlyAskedTopics: z
    .string()
    .trim()
    .max(500, "Frequently asked topics must be under 500 characters.")
    .optional(),
});

export const GapAnswerSchema = z.object({
  questionId: z.string(),
  answer: z.string().trim().min(1, "Answer is required.").max(500),
});

export const TeacherIntakeSchema = z.object({
  context: IntakeContextSchema,
  audience: IntakeAudienceSchema.optional(),
  style: IntakeStyleSchema.optional(),
  examFocus: IntakeExamFocusSchema.optional(),
  gapAnswers: z.array(GapAnswerSchema).optional(),
});

export type TeacherIntake = z.infer<typeof TeacherIntakeSchema>;
export type IntakeContext = z.infer<typeof IntakeContextSchema>;
export type IntakeAudience = z.infer<typeof IntakeAudienceSchema>;
export type IntakeStyle = z.infer<typeof IntakeStyleSchema>;
export type IntakeExamFocus = z.infer<typeof IntakeExamFocusSchema>;
export type GapAnswer = z.infer<typeof GapAnswerSchema>;

export type GapQuestion = z.infer<typeof GapQuestionSchema>;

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