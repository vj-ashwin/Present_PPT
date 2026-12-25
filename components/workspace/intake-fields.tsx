import type { ChangeEvent } from "react";
import type { IntakeDraft } from "@/lib/validation/intake-payload";
import { recommendedSlideCountRange } from "@/lib/validation/intake-schema";
import type { IntakeForm } from "./use-intake";

const CLASS_LEVEL_LABELS: Record<string, string> = {
  intro: "Introductory / 100-level",
  intermediate: "Intermediate / 200–300-level",
  advanced: "Advanced / 400-level",
  graduate: "Graduate",
};

const APPROACH_LABELS: Record<string, string> = {
  theory_first: "Theory first, then examples",
  problem_first: "Problem first, then theory",
  mixed: "Mixed / interleaved",
};

interface IntakeFieldsProps {
  intake: IntakeDraft | null;
  onChange: IntakeForm["handleFieldChange"];
}

/** The context, audience, style, and exam focus sections. */
export function IntakeFields({ intake, onChange }: IntakeFieldsProps) {
  const duration = Number(intake?.context?.durationMinutes);
  const hasValidDuration = Number.isFinite(duration) && duration >= 5;
  const slideRange = hasValidDuration
    ? recommendedSlideCountRange(duration)
    : { min: 15, max: 20, recommended: 18 };
  const displayDuration = hasValidDuration ? duration : 50;

  return (
    <>
      <section className="rounded-lg border border-slate-300 p-5">
        <h2 className="text-base font-semibold text-slate-900">Context</h2>
        <p className="mt-2 text-sm text-slate-600">
          Required fields are marked with an asterisk.
        </p>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="subject" className="block text-sm font-medium text-slate-700 mb-1">
              Subject / Course <span className="text-red-500">*</span>
            </label>
            <input
              id="subject"
              type="text"
              value={intake?.context?.subject ?? ""}
              onChange={(e: ChangeEvent<HTMLInputElement>) =>
                onChange("context", "subject", e.target.value)
              }
              placeholder="e.g., Machine Learning, Linear Algebra"
              maxLength={100}
              required
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
            />
          </div>

          <div>
            <label htmlFor="unitOrChapter" className="block text-sm font-medium text-slate-700 mb-1">
              Unit / Chapter
            </label>
            <input
              id="unitOrChapter"
              type="text"
              value={intake?.context?.unitOrChapter ?? ""}
              onChange={(e: ChangeEvent<HTMLInputElement>) =>
                onChange("context", "unitOrChapter", e.target.value)
              }
              placeholder="e.g., Chapter 3: Gradient Descent"
              maxLength={100}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
            />
          </div>

          <div>
            <label htmlFor="classLevel" className="block text-sm font-medium text-slate-700 mb-1">
              Class Level
            </label>
            <select
              id="classLevel"
              value={intake?.context?.classLevel ?? ""}
              onChange={(e: ChangeEvent<HTMLSelectElement>) =>
                onChange("context", "classLevel", e.target.value)
              }
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
            >
              <option value="">Select…</option>
              <option value="intro">{CLASS_LEVEL_LABELS.intro}</option>
              <option value="intermediate">{CLASS_LEVEL_LABELS.intermediate}</option>
              <option value="advanced">{CLASS_LEVEL_LABELS.advanced}</option>
              <option value="graduate">{CLASS_LEVEL_LABELS.graduate}</option>
            </select>
          </div>

          <div>
            <label htmlFor="durationMinutes" className="block text-sm font-medium text-slate-700 mb-1">
              Lecture Duration (minutes) <span className="text-red-500">*</span>
            </label>
            <input
              id="durationMinutes"
              type="number"
              min={5}
              max={600}
              step={1}
              value={intake?.context?.durationMinutes ?? 50}
              onChange={(e: ChangeEvent<HTMLInputElement>) =>
                onChange(
                  "context",
                  "durationMinutes",
                  e.target.value === "" ? "" : Number(e.target.value),
                )
              }
              required
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
            />
            <p className="mt-2 text-xs text-slate-500">
              Recommended slide count: <strong>{slideRange.recommended}</strong>{" "}
              (range {slideRange.min}–{slideRange.max} slides for{" "}
              {displayDuration} min)
            </p>
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="syllabusOrExamBoard" className="block text-sm font-medium text-slate-700 mb-1">
              Syllabus / Exam Board
            </label>
            <input
              id="syllabusOrExamBoard"
              type="text"
              value={intake?.context?.syllabusOrExamBoard ?? ""}
              onChange={(e: ChangeEvent<HTMLInputElement>) =>
                onChange(
                  "context",
                  "syllabusOrExamBoard",
                  e.target.value,
                )
              }
              placeholder="e.g., AP Calculus BC, AQA A-Level Physics, University midterm"
              maxLength={200}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
            />
          </div>
        </div>
      </section>

      <section className="rounded-lg border border-slate-300 p-5">
        <h2 className="text-base font-semibold text-slate-900">Audience</h2>
        <p className="mt-2 text-sm text-slate-600">
          Describe who this lecture is for. All fields optional.
        </p>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor="priorKnowledge" className="block text-sm font-medium text-slate-700 mb-1">
              Prior Knowledge
            </label>
            <textarea
              id="priorKnowledge"
              value={intake?.audience?.priorKnowledge ?? ""}
              onChange={(e: ChangeEvent<HTMLTextAreaElement>) =>
                onChange("audience", "priorKnowledge", e.target.value)
              }
              placeholder="What concepts, skills, or prerequisites do students already have?"
              maxLength={500}
              rows={3}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="weakAreas" className="block text-sm font-medium text-slate-700 mb-1">
              Known Weak Areas / Misconceptions
            </label>
            <textarea
              id="weakAreas"
              value={intake?.audience?.weakAreas ?? ""}
              onChange={(e: ChangeEvent<HTMLTextAreaElement>) =>
                onChange("audience", "weakAreas", e.target.value)
              }
              placeholder="Where do students typically struggle? What misconceptions should be addressed?"
              maxLength={500}
              rows={3}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
            />
          </div>

          <div>
            <label htmlFor="language" className="block text-sm font-medium text-slate-700 mb-1">
              Language / Locale
            </label>
            <input
              id="language"
              type="text"
              value={intake?.audience?.language ?? ""}
              onChange={(e: ChangeEvent<HTMLInputElement>) =>
                onChange("audience", "language", e.target.value)
              }
              placeholder="e.g., English (US), Hindi, Spanish"
              maxLength={50}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
            />
          </div>
        </div>
      </section>

      <section className="rounded-lg border border-slate-300 p-5">
        <h2 className="text-base font-semibold text-slate-900">Style Preferences</h2>
        <p className="mt-2 text-sm text-slate-600">
          How should the lecture be structured? All fields optional.
        </p>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="approach" className="block text-sm font-medium text-slate-700 mb-1">
              Pedagogical Approach
            </label>
            <select
              id="approach"
              value={intake?.style?.approach ?? ""}
              onChange={(e: ChangeEvent<HTMLSelectElement>) =>
                onChange("style", "approach", e.target.value)
              }
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
            >
              <option value="">Select…</option>
              <option value="theory_first">{APPROACH_LABELS.theory_first}</option>
              <option value="problem_first">{APPROACH_LABELS.problem_first}</option>
              <option value="mixed">{APPROACH_LABELS.mixed}</option>
            </select>
          </div>

          <div className="flex items-end gap-4">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={intake?.style?.showDerivations ?? false}
                onChange={(e: ChangeEvent<HTMLInputElement>) =>
                  onChange("style", "showDerivations", e.target.checked)
                }
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span className="text-sm text-slate-700">Show mathematical derivations</span>
            </label>
          </div>

          <div>
            <label htmlFor="workedExamplesCount" className="block text-sm font-medium text-slate-700 mb-1">
              Worked Examples
            </label>
            <input
              id="workedExamplesCount"
              type="number"
              min={0}
              max={10}
              step={1}
              value={intake?.style?.workedExamplesCount ?? 2}
              onChange={(e: ChangeEvent<HTMLInputElement>) =>
                onChange(
                  "style",
                  "workedExamplesCount",
                  e.target.value === "" ? "" : Number(e.target.value),
                )
              }
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
            />
            <p className="mt-1 text-xs text-slate-500">Number of fully worked examples to include.</p>
          </div>
        </div>
      </section>

      <section className="rounded-lg border border-slate-300 p-5">
        <h2 className="text-base font-semibold text-slate-900">Exam Focus</h2>
        <p className="mt-2 text-sm text-slate-600">
          What should the deck emphasize for assessment? All fields optional.
        </p>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor="marksWeightage" className="block text-sm font-medium text-slate-700 mb-1">
              Marks Weightage
            </label>
            <input
              id="marksWeightage"
              type="text"
              value={intake?.examFocus?.marksWeightage ?? ""}
              onChange={(e: ChangeEvent<HTMLInputElement>) =>
                onChange("examFocus", "marksWeightage", e.target.value)
              }
              placeholder="e.g., This topic is 15% of the final exam; 2 long-answer questions typical"
              maxLength={200}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="previousYearQuestions" className="block text-sm font-medium text-slate-700 mb-1">
              Previous-Year Questions
            </label>
            <textarea
              id="previousYearQuestions"
              value={intake?.examFocus?.previousYearQuestions ?? ""}
              onChange={(e: ChangeEvent<HTMLTextAreaElement>) =>
                onChange(
                  "examFocus",
                  "previousYearQuestions",
                  e.target.value,
                )
              }
              placeholder="Paste or describe representative past exam questions for this topic."
              maxLength={500}
              rows={3}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="frequentlyAskedTopics" className="block text-sm font-medium text-slate-700 mb-1">
              Frequently Asked Topics
            </label>
            <textarea
              id="frequentlyAskedTopics"
              value={intake?.examFocus?.frequentlyAskedTopics ?? ""}
              onChange={(e: ChangeEvent<HTMLTextAreaElement>) =>
                onChange(
                  "examFocus",
                  "frequentlyAskedTopics",
                  e.target.value,
                )
              }
              placeholder="What sub-topics or question types appear repeatedly in exams?"
              maxLength={500}
              rows={3}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
            />
          </div>
        </div>
      </section>
    </>
  );
}
