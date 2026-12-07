import type { TeacherIntake } from "./intake-schema";

const CLASS_LEVELS = ["intro", "intermediate", "advanced", "graduate"] as const;
const APPROACHES = ["theory_first", "problem_first", "mixed"] as const;

type ClassLevel = (typeof CLASS_LEVELS)[number];
type Approach = (typeof APPROACHES)[number];

/**
 * Loose shape used by the intake form while it is being edited. Required
 * context values become concrete only when buildIntakePayload runs.
 */
export interface IntakeDraft {
  context?: {
    subject?: string;
    unitOrChapter?: string;
    classLevel?: string;
    durationMinutes?: number | string;
    syllabusOrExamBoard?: string;
  };
  audience?: {
    priorKnowledge?: string;
    weakAreas?: string;
    language?: string;
  };
  style?: {
    approach?: string;
    showDerivations?: boolean;
    workedExamplesCount?: number | string;
  };
  examFocus?: {
    marksWeightage?: string;
    previousYearQuestions?: string;
    frequentlyAskedTopics?: string;
  };
  gapAnswers?: { questionId: string; answer: string }[];
}

function clean(value: string | undefined): string {
  return value?.trim() ?? "";
}

function asClassLevel(value: string | undefined): ClassLevel | undefined {
  return CLASS_LEVELS.includes(value as ClassLevel)
    ? (value as ClassLevel)
    : undefined;
}

function asApproach(value: string | undefined): Approach | undefined {
  return APPROACHES.includes(value as Approach)
    ? (value as Approach)
    : undefined;
}

function optionalNumber(
  value: number | string | undefined,
  label: string,
  min: number,
  max: number,
): number | undefined {
  if (value === undefined || value === "") return undefined;

  const parsed = Number(value);
  if (
    !Number.isInteger(parsed) ||
    parsed < min ||
    parsed > max
  ) {
    throw new Error(`${label} must be a whole number between ${min} and ${max}.`);
  }

  return parsed;
}

/**
 * Converts form state into the exact JSON body accepted by
 * TeacherIntakeSchema. Empty strings are omitted rather than sent as invalid
 * enum values, and unfinished gap answers are dropped.
 */
export function buildIntakePayload(
  draft: IntakeDraft | null,
  gapAnswers: Record<string, string> = {},
): TeacherIntake {
  const contextInput = draft?.context ?? {};
  const subject = clean(contextInput.subject);

  if (!subject) {
    throw new Error("Subject / course is required.");
  }

  const duration = Number(contextInput.durationMinutes);
  if (!Number.isInteger(duration) || duration < 5 || duration > 600) {
    throw new Error(
      "Lecture duration must be a whole number between 5 and 600 minutes.",
    );
  }

  const unitOrChapter = clean(contextInput.unitOrChapter);
  const syllabusOrExamBoard = clean(contextInput.syllabusOrExamBoard);
  const classLevel = asClassLevel(contextInput.classLevel);

  const context: TeacherIntake["context"] = {
    subject,
    durationMinutes: duration,
    ...(unitOrChapter ? { unitOrChapter } : {}),
    ...(classLevel ? { classLevel } : {}),
    ...(syllabusOrExamBoard ? { syllabusOrExamBoard } : {}),
  };

  const priorKnowledge = clean(draft?.audience?.priorKnowledge);
  const weakAreas = clean(draft?.audience?.weakAreas);
  const language = clean(draft?.audience?.language);
  const audience = {
    ...(priorKnowledge ? { priorKnowledge } : {}),
    ...(weakAreas ? { weakAreas } : {}),
    ...(language ? { language } : {}),
  };

  const approach = asApproach(draft?.style?.approach);
  const showDerivations =
    typeof draft?.style?.showDerivations === "boolean"
      ? draft.style.showDerivations
      : undefined;
  const workedExamplesCount = optionalNumber(
    draft?.style?.workedExamplesCount,
    "Worked examples",
    0,
    10,
  );
  const style = {
    ...(approach ? { approach } : {}),
    ...(showDerivations !== undefined ? { showDerivations } : {}),
    ...(workedExamplesCount !== undefined ? { workedExamplesCount } : {}),
  };

  const marksWeightage = clean(draft?.examFocus?.marksWeightage);
  const previousYearQuestions = clean(
    draft?.examFocus?.previousYearQuestions,
  );
  const frequentlyAskedTopics = clean(
    draft?.examFocus?.frequentlyAskedTopics,
  );
  const examFocus = {
    ...(marksWeightage ? { marksWeightage } : {}),
    ...(previousYearQuestions ? { previousYearQuestions } : {}),
    ...(frequentlyAskedTopics ? { frequentlyAskedTopics } : {}),
  };

  const combinedAnswers = new Map<string, string>();
  for (const item of draft?.gapAnswers ?? []) {
    combinedAnswers.set(item.questionId, item.answer);
  }
  for (const [questionId, answer] of Object.entries(gapAnswers)) {
    combinedAnswers.set(questionId, answer);
  }

  const answers = [...combinedAnswers.entries()]
    .map(([questionId, answer]) => ({
      questionId: questionId.trim(),
      answer: answer.trim(),
    }))
    .filter((entry) => entry.questionId.length > 0 && entry.answer.length > 0)
    .slice(0, 20);

  return {
    context,
    ...(Object.keys(audience).length > 0 ? { audience } : {}),
    ...(Object.keys(style).length > 0 ? { style } : {}),
    ...(Object.keys(examFocus).length > 0 ? { examFocus } : {}),
    ...(answers.length > 0 ? { gapAnswers: answers } : {}),
  };
}
