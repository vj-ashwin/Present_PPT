"use client";

import { useEffect, useState, type FormEvent, type ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useRequireAuth } from "@/components/ui/use-auth";
import { apiFetch, ApiClientError } from "@/lib/api/client";
import type { TeacherIntake, GapQuestion } from "@/lib/validation/intake-schema";
import { recommendedSlideCountRange } from "@/lib/validation/intake-schema";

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

type IntakeSection = "context" | "audience" | "style" | "examFocus";

function handleInputChange(
  intake: TeacherIntake | null,
  section: IntakeSection,
  field: string,
  value: string | number | boolean,
): TeacherIntake {
  const next = intake
    ? { ...intake, [section]: { ...(intake[section] ?? {}), [field]: value } }
    : { context: {}, audience: {}, style: {}, examFocus: {}, gapAnswers: [] };
  return next as TeacherIntake;
}

export function IntakePage({ projectId }: { projectId: string }) {
  const router = useRouter();
  const { user, loading: authLoading } = useRequireAuth();

  const [intake, setIntake] = useState<TeacherIntake | null>(null);
  const [gaps, setGaps] = useState<{ questions: GapQuestion[]; summary?: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [gapAnswers, setGapAnswers] = useState<Record<string, string>>({});
  const [topic, setTopic] = useState("");

  useEffect(() => {
    if (authLoading || !user || !projectId) return;

    let cancelled = false;

    const loadIntake = async () => {
      setLoading(true);
      setError(null);

      try {
        const response = await apiFetch(`/api/projects/${projectId}/intake`);
        const data = await response.json();

        if (!cancelled) {
          setIntake(data.intake);
          setGaps(data.gaps);

          if (data.intake?.context?.durationMinutes) {
            setTopic(data.intake.context.unitOrChapter ?? "");
          }
        }
      } catch (err) {
        if (!cancelled) {
          if (err instanceof ApiClientError && err.status === 401) {
            router.replace("/signin");
            return;
          }
          setError(err instanceof Error ? err.message : "Failed to load intake.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    loadIntake();

    return () => {
      cancelled = true;
    };
  }, [authLoading, projectId, router, user]);

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setSaving(true);

    try {
      const payload: TeacherIntake = {
        ...(intake ?? { context: {} }),
        context: {
          ...(intake?.context ?? {}),
          subject: intake?.context?.subject ?? "",
          durationMinutes: Number(intake?.context?.durationMinutes ?? 50),
        },
        gapAnswers: Object.entries(gapAnswers).map(([questionId, answer]) => ({
          questionId,
          answer,
        })),
      };

      const response = await apiFetch(`/api/projects/${projectId}/intake`, {
        method: "POST",
        body: JSON.stringify(payload),
      });

      const data = await response.json();
      if (data.success) {
        setIntake(payload);
        setError(null);
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace("/signin");
        return;
      }
      setError(err instanceof Error ? err.message : "Failed to save intake.");
    } finally {
      setSaving(false);
    }
  };

  const handleDetectGaps = async () => {
    if (!topic.trim()) {
      setError("Enter a topic or unit/chapter first to detect gaps.");
      return;
    }

    setError(null);
    setDetecting(true);

    try {
      const response = await apiFetch(`/api/projects/${projectId}/intake`, {
        method: "PUT",
        body: JSON.stringify({ action: "detect-gaps", topic: topic.trim() }),
      });
      const data = await response.json();
      setGaps(data.gaps);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace("/signin");
        return;
      }
      setError(err instanceof Error ? err.message : "Failed to detect gaps.");
    } finally {
      setDetecting(false);
    }
  };

  const handleClearGaps = async () => {
    setError(null);
    try {
      await apiFetch(`/api/projects/${projectId}/intake`, {
        method: "PUT",
        body: JSON.stringify({ action: "clear-gaps" }),
      });
      setGaps(null);
      setGapAnswers({});
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace("/signin");
        return;
      }
      setError(err instanceof Error ? err.message : "Failed to clear gaps.");
    }
  };

  if (authLoading || loading) {
    return (
      <main className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-4xl items-center justify-center px-6">
        <p className="text-sm text-slate-500" aria-live="polite">
          Loading intake…
        </p>
      </main>
    );
  }

  const slideRange = intake?.context?.durationMinutes
    ? recommendedSlideCountRange(intake.context.durationMinutes)
    : { min: 15, max: 20, recommended: 18 };

  return (
    <main className="mx-auto max-w-4xl px-6 py-12">
      <div className="flex items-start justify-between gap-6 mb-8">
        <div>
          <p className="text-sm font-medium uppercase tracking-[0.2em] text-slate-500">
            Structured intake
          </p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight text-slate-900">
            Clarify the lecture
          </h1>
          <p className="mt-2 text-slate-600">
            Answer the questions below so the AI can draft an outline that matches your
            course, students, and exam expectations. Unanswered items will be asked, never
            guessed.
          </p>
        </div>
        <Link
          href={`/projects/${projectId}`}
          className="shrink-0 rounded-md border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100"
        >
          Back to project
        </Link>
      </div>

      {error ? (
        <div
          role="alert"
          className="mb-6 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          {error}
        </div>
      ) : null}

      <form onSubmit={handleSave} className="space-y-8">
        <section className="rounded-lg border border-slate-300 p-6">
          <h2 className="text-xl font-semibold text-slate-900">Context</h2>
          <p className="mt-2 text-sm text-slate-600">
            Required fields are marked with an asterisk.
          </p>

          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            <div>
              <label
                htmlFor="subject"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                Subject / Course <span className="text-red-500">*</span>
              </label>
              <input
                id="subject"
                type="text"
                value={intake?.context?.subject ?? ""}
                onChange={(e: ChangeEvent<HTMLInputElement>) =>
                  setIntake(handleInputChange(intake, "context", "subject", e.target.value))
                }
                placeholder="e.g., Machine Learning, Linear Algebra"
                maxLength={100}
                required
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
              />
            </div>

            <div>
              <label
                htmlFor="unitOrChapter"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                Unit / Chapter
              </label>
              <input
                id="unitOrChapter"
                type="text"
                value={intake?.context?.unitOrChapter ?? ""}
                onChange={(e: ChangeEvent<HTMLInputElement>) =>
                  setIntake(handleInputChange(intake, "context", "unitOrChapter", e.target.value))
                }
                onBlur={() => {
                  if (topic !== intake?.context?.unitOrChapter) {
                    setTopic(intake?.context?.unitOrChapter ?? "");
                  }
                }}
                placeholder="e.g., Chapter 3: Gradient Descent"
                maxLength={100}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
              />
            </div>

            <div>
              <label
                htmlFor="classLevel"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                Class Level
              </label>
              <select
                id="classLevel"
                value={intake?.context?.classLevel ?? ""}
                onChange={(e: ChangeEvent<HTMLSelectElement>) =>
                  setIntake(handleInputChange(intake, "context", "classLevel", e.target.value))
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
              <label
                htmlFor="durationMinutes"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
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
                  setIntake(handleInputChange(intake, "context", "durationMinutes", Number(e.target.value) || 0))
                }
                required
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
              />
              <p className="mt-2 text-xs text-slate-500">
                Recommended slide count: <strong>{slideRange.recommended}</strong> (range
                {slideRange.min}–{slideRange.max} slides for {intake?.context?.durationMinutes ?? 50} min)
              </p>
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="syllabusOrExamBoard"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                Syllabus / Exam Board
              </label>
              <input
                id="syllabusOrExamBoard"
                type="text"
                value={intake?.context?.syllabusOrExamBoard ?? ""}
                onChange={(e: ChangeEvent<HTMLInputElement>) =>
                  setIntake(handleInputChange(intake, "context", "syllabusOrExamBoard", e.target.value))
                }
                placeholder="e.g., AP Calculus BC, AQA A-Level Physics, University midterm"
                maxLength={200}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
              />
            </div>
          </div>
        </section>

        <section className="rounded-lg border border-slate-300 p-6">
          <h2 className="text-xl font-semibold text-slate-900">Audience</h2>
          <p className="mt-2 text-sm text-slate-600">
            Describe who this lecture is for. All fields optional.
          </p>

          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label
                htmlFor="priorKnowledge"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                Prior Knowledge
              </label>
              <textarea
                id="priorKnowledge"
                value={intake?.audience?.priorKnowledge ?? ""}
                onChange={(e: ChangeEvent<HTMLTextAreaElement>) =>
                  setIntake(handleInputChange(intake, "audience", "priorKnowledge", e.target.value))
                }
                placeholder="What concepts, skills, or prerequisites do students already have?"
                maxLength={500}
                rows={3}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="weakAreas"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                Known Weak Areas / Misconceptions
              </label>
              <textarea
                id="weakAreas"
                value={intake?.audience?.weakAreas ?? ""}
                onChange={(e: ChangeEvent<HTMLTextAreaElement>) =>
                  setIntake(handleInputChange(intake, "audience", "weakAreas", e.target.value))
                }
                placeholder="Where do students typically struggle? What misconceptions should be addressed?"
                maxLength={500}
                rows={3}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
              />
            </div>

            <div>
              <label
                htmlFor="language"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                Language / Locale
              </label>
              <input
                id="language"
                type="text"
                value={intake?.audience?.language ?? ""}
                onChange={(e: ChangeEvent<HTMLInputElement>) =>
                  setIntake(handleInputChange(intake, "audience", "language", e.target.value))
                }
                placeholder="e.g., English (US), Hindi, Spanish"
                maxLength={50}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
              />
            </div>
          </div>
        </section>

        <section className="rounded-lg border border-slate-300 p-6">
          <h2 className="text-xl font-semibold text-slate-900">Style Preferences</h2>
          <p className="mt-2 text-sm text-slate-600">
            How should the lecture be structured? All fields optional.
          </p>

          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            <div>
              <label
                htmlFor="approach"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                Pedagogical Approach
              </label>
              <select
                id="approach"
                value={intake?.style?.approach ?? ""}
                onChange={(e: ChangeEvent<HTMLSelectElement>) =>
                  setIntake(handleInputChange(intake, "style", "approach", e.target.value))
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
                    setIntake(handleInputChange(intake, "style", "showDerivations", e.target.checked))
                  }
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span className="text-sm text-slate-700">Show mathematical derivations</span>
              </label>
            </div>

            <div>
              <label
                htmlFor="workedExamplesCount"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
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
                  setIntake(handleInputChange(intake, "style", "workedExamplesCount", Number(e.target.value) || 0))
                }
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
              />
              <p className="mt-1 text-xs text-slate-500">Number of fully worked examples to include.</p>
            </div>
          </div>
        </section>

        <section className="rounded-lg border border-slate-300 p-6">
          <h2 className="text-xl font-semibold text-slate-900">Exam Focus</h2>
          <p className="mt-2 text-sm text-slate-600">
            What should the deck emphasize for assessment? All fields optional.
          </p>

          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label
                htmlFor="marksWeightage"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                Marks Weightage
              </label>
              <input
                id="marksWeightage"
                type="text"
                value={intake?.examFocus?.marksWeightage ?? ""}
                onChange={(e: ChangeEvent<HTMLInputElement>) =>
                  setIntake(handleInputChange(intake, "examFocus", "marksWeightage", e.target.value))
                }
                placeholder="e.g., This topic is 15% of the final exam; 2 long-answer questions typical"
                maxLength={200}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="previousYearQuestions"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                Previous-Year Questions
              </label>
              <textarea
                id="previousYearQuestions"
                value={intake?.examFocus?.previousYearQuestions ?? ""}
                onChange={(e: ChangeEvent<HTMLTextAreaElement>) =>
                  setIntake(handleInputChange(intake, "examFocus", "previousYearQuestions", e.target.value))
                }
                placeholder="Paste or describe representative past exam questions for this topic."
                maxLength={500}
                rows={3}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
              />
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="frequentlyAskedTopics"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                Frequently Asked Topics
              </label>
              <textarea
                id="frequentlyAskedTopics"
                value={intake?.examFocus?.frequentlyAskedTopics ?? ""}
                onChange={(e: ChangeEvent<HTMLTextAreaElement>) =>
                  setIntake(handleInputChange(intake, "examFocus", "frequentlyAskedTopics", e.target.value))
                }
                placeholder="What sub-topics or question types appear repeatedly in exams?"
                maxLength={500}
                rows={3}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
              />
            </div>
          </div>
        </section>

        {gaps?.questions?.length ? (
          <section className="rounded-lg border border-amber-300 bg-amber-50 p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-xl font-semibold text-slate-900 flex items-center gap-2">
                  <svg className="w-5 h-5 text-amber-700" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  Source Gap Questions
                </h2>
                <p className="mt-2 text-sm text-slate-600">
                  The AI found potential ambiguities in your sources for this topic. Please
                  clarify each item so the outline reflects your intent.
                </p>
                {gaps.summary && (
                  <p className="mt-2 text-sm text-slate-700 italic">{gaps.summary}</p>
                )}
              </div>
              <button
                type="button"
                onClick={handleClearGaps}
                className="shrink-0 text-sm font-medium text-red-700 underline underline-offset-4 hover:text-red-800"
              >
                Clear all gap questions
              </button>
            </div>

            <div className="mt-6 space-y-5">
              {gaps.questions.map((q) => (
                <div
                  key={q.questionId ?? q.question}
                  className="rounded-lg border border-slate-300 bg-white p-5"
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex-1">
                      <p className="font-medium text-slate-900">{q.question}</p>
                      <p className="mt-1 text-xs text-slate-500">{q.why}</p>
                      <p className="mt-2 text-xs text-slate-500">
                        <span className="font-medium">Evidence:</span>{" "}
                        {q.sourceEvidence
                          .map((e: string, i: number) => `${i + 1}. ${e}`)
                          .join("; ")}
                      </p>
                    </div>
                    <span
                      className="shrink-0 rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600 capitalize"
                    >
                      {q.area.replace("_", " ")}
                    </span>
                  </div>

                  <div className="mt-4">
                    <label className="block text-sm font-medium text-slate-700 mb-1">
                      Your choice / answer
                    </label>
                    <select
                      value={gapAnswers[q.questionId ?? q.question] ?? ""}
                      onChange={(e: ChangeEvent<HTMLSelectElement>) =>
                        setGapAnswers((prev) => ({ ...prev, [q.questionId ?? q.question]: e.target.value }))
                      }
                      className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
                    >
                      <option value="">Select an option or type your own…</option>
                      {q.options.map((opt: string) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                    <p className="mt-1 text-xs text-slate-500">
                      You can type a custom answer by selecting the field and typing.
                    </p>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-5 flex items-center gap-4">
              <button
                type="button"
                onClick={handleDetectGaps}
                disabled={detecting || !topic.trim()}
                className="rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-400"
              >
                {detecting ? "Detecting gaps…" : "Re-detect gaps for topic"}
              </button>
              <input
                type="text"
                value={topic}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setTopic(e.target.value)}
                placeholder="Topic for gap detection (e.g., Gradient Descent)"
                className="flex-1 rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
              />
            </div>
          </section>
        ) : (
          <div className="mt-6 rounded-lg border border-dashed border-slate-300 p-6 text-center">
            <p className="text-slate-600">
              Enter a topic in the Context section above, then click{" "}
              <button
                type="button"
                onClick={handleDetectGaps}
                disabled={detecting || !topic.trim()}
                className="text-blue-700 underline font-medium hover:text-blue-800 disabled:text-slate-400 disabled:cursor-not-allowed"
              >
                Detect Gaps
              </button>{" "}
              to let the AI scan your sources for ambiguities.
            </p>
            {detecting && (
              <p className="mt-2 text-sm text-slate-600" aria-live="polite">
                Scanning sources for this topic…
              </p>
            )}
          </div>
        )}

        <div className="flex items-center justify-end gap-4 pt-4 border-t border-slate-200">
          <Link
            href={`/projects/${projectId}`}
            className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={saving}
            className="rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-400"
          >
            {saving ? "Saving…" : "Save Intake"}
          </button>
        </div>
      </form>
    </main>
  );
}