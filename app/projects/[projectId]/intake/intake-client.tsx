"use client";

import { useEffect, useState, type FormEvent, type ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useRequireAuth } from "@/components/ui/use-auth";
import { apiFetch, ApiClientError } from "@/lib/api/client";
import {
  TeacherIntakeSchema,
  GapDetectionSchema,
  recommendedSlideCountRange,
  type GapQuestion,
} from "@/lib/validation/intake-schema";
import {
  buildIntakePayload,
  type IntakeDraft,
} from "@/lib/validation/intake-payload";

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

type LoadedGaps = {
  questions: GapQuestion[];
  summary?: string;
};

function handleInputChange(
  draft: IntakeDraft | null,
  section: IntakeSection,
  field: string,
  value: string | number | boolean,
): IntakeDraft {
  const base: IntakeDraft = draft ?? {
    context: {},
    audience: {},
    style: {},
    examFocus: {},
    gapAnswers: [],
  };

  return {
    ...base,
    [section]: {
      ...(base[section] ?? {}),
      [field]: value,
    },
  } as IntakeDraft;
}

function Spinner() {
  return (
    <svg
      className="h-4 w-4 animate-spin"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <circle
        className="opacity-25"
        cx="12"
        cy="12"
        r="10"
        stroke="currentColor"
        strokeWidth="4"
      />
      <path
        className="opacity-75"
        fill="currentColor"
        d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"
      />
    </svg>
  );
}

export function IntakePage({ projectId }: { projectId: string }) {
  const router = useRouter();
  const { user, loading: authLoading } = useRequireAuth();

  const [intake, setIntake] = useState<IntakeDraft | null>(null);
  const [gaps, setGaps] = useState<LoadedGaps | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [gapError, setGapError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSucceeded, setSaveSucceeded] = useState(false);
  const [gapAnswers, setGapAnswers] = useState<Record<string, string>>({});
  const [topic, setTopic] = useState("");
  const [topicTouched, setTopicTouched] = useState(false);

  useEffect(() => {
    if (authLoading || !user || !projectId) return;

    let cancelled = false;

    const loadIntake = async () => {
      setLoading(true);
      setError(null);
      setGapError(null);

      try {
        const response = await apiFetch(`/api/projects/${projectId}/intake`);
        const data = (await response.json()) as {
          intake?: unknown;
          gaps?: unknown;
        };

        if (cancelled) return;

        let loadedIntake: IntakeDraft | null = null;

        if (data.intake) {
          const parsed = TeacherIntakeSchema.safeParse(data.intake);
          if (!parsed.success) {
            throw new Error(
              "The saved intake could not be read. Please fill it in and save again.",
            );
          }
          loadedIntake = parsed.data;
        }

        // Seed the displayed 50-minute default so a first-time save sends the
        // same value the form is already showing.
        setIntake(loadedIntake ?? { context: { durationMinutes: 50 } });

        if (loadedIntake?.gapAnswers?.length) {
          const answers: Record<string, string> = {};
          for (const item of loadedIntake.gapAnswers) {
            answers[item.questionId] = item.answer;
          }
          setGapAnswers(answers);
        } else {
          setGapAnswers({});
        }

        if (data.gaps) {
          const parsed = GapDetectionSchema.safeParse(data.gaps);
          if (parsed.success) {
            setGaps(parsed.data);
          } else {
            setGaps(null);
            setGapError(
              "Saved gap questions could not be read. Detect them again.",
            );
          }
        } else {
          setGaps(null);
        }

        const initialTopic =
          loadedIntake?.context?.unitOrChapter?.trim() ||
          loadedIntake?.context?.subject?.trim() ||
          "";
        setTopic(initialTopic);
        setTopicTouched(false);
      } catch (err) {
        if (!cancelled) {
          if (err instanceof ApiClientError && err.status === 401) {
            router.replace("/signin");
            return;
          }
          setError(
            err instanceof Error ? err.message : "Failed to load intake.",
          );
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

  const updateDraft = (
    section: IntakeSection,
    field: string,
    value: string | number | boolean,
  ) => {
    setIntake((current) => handleInputChange(current, section, field, value));
    setSaveError(null);
    setSaveSucceeded(false);
  };

  const handleFieldChange = (
    section: IntakeSection,
    field: string,
    value: string | number | boolean,
  ) => {
    updateDraft(section, field, value);

    if (section === "context" && field === "unitOrChapter" && typeof value === "string") {
      setGapError(null);
      if (!topicTouched) {
        setTopic(value);
      }
    }
  };

  const updateGapAnswer = (questionKey: string, answer: string) => {
    setGapAnswers((current) => ({ ...current, [questionKey]: answer }));
    setSaveError(null);
    setSaveSucceeded(false);
  };

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;

    setSaveError(null);
    setSaveSucceeded(false);
    setSaving(true);

    try {
      const payload = buildIntakePayload(intake, gapAnswers);
      const response = await apiFetch(`/api/projects/${projectId}/intake`, {
        method: "POST",
        body: JSON.stringify(payload),
      });

      const data = (await response.json()) as { success?: boolean };
      if (!data.success) {
        throw new Error(
          "The server did not confirm that the intake was saved. Try again.",
        );
      }

      setIntake(payload);
      setSaveSucceeded(true);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace("/signin");
        return;
      }
      setSaveError(
        err instanceof Error ? err.message : "Failed to save intake.",
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDetectGaps = async () => {
    const trimmedTopic = topic.trim();

    if (!trimmedTopic) {
      setGapError("Enter a topic or unit/chapter first to detect gaps.");
      return;
    }

    if (detecting || saving) return;

    setGapError(null);
    setError(null);
    setDetecting(true);

    try {
      const response = await apiFetch(`/api/projects/${projectId}/intake`, {
        method: "PUT",
        body: JSON.stringify({ action: "detect-gaps", topic: trimmedTopic }),
      });
      const data = (await response.json()) as { gaps?: unknown };
      const parsed = GapDetectionSchema.safeParse(data.gaps);

      if (!parsed.success) {
        throw new Error(
          "The server returned gap questions in an unexpected format. Try again.",
        );
      }

      setGaps(parsed.data);
      setSaveSucceeded(false);

      const allowedKeys = new Set(
        parsed.data.questions.map(
          (question) => question.questionId ?? question.question,
        ),
      );
      setGapAnswers((current) =>
        Object.fromEntries(
          Object.entries(current).filter(([key]) => allowedKeys.has(key)),
        ),
      );
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace("/signin");
        return;
      }
      setGapError(
        err instanceof Error ? err.message : "Failed to detect gaps.",
      );
    } finally {
      setDetecting(false);
    }
  };

  const handleClearGaps = async () => {
    if (detecting || saving) return;

    setGapError(null);

    try {
      await apiFetch(`/api/projects/${projectId}/intake`, {
        method: "PUT",
        body: JSON.stringify({ action: "clear-gaps" }),
      });
      setGaps(null);
      setGapAnswers({});
      setSaveSucceeded(false);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace("/signin");
        return;
      }
      setGapError(
        err instanceof Error ? err.message : "Failed to clear gaps.",
      );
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

  const duration = Number(intake?.context?.durationMinutes);
  const hasValidDuration = Number.isFinite(duration) && duration >= 5;
  const slideRange = hasValidDuration
    ? recommendedSlideCountRange(duration)
    : { min: 15, max: 20, recommended: 18 };
  const displayDuration = hasValidDuration ? duration : 50;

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
                  handleFieldChange("context", "subject", e.target.value)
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
                  handleFieldChange("context", "unitOrChapter", e.target.value)
                }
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
                  handleFieldChange("context", "classLevel", e.target.value)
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
                  handleFieldChange(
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
                  handleFieldChange(
                    "context",
                    "syllabusOrExamBoard",
                    e.target.value,
                  )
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
                  handleFieldChange("audience", "priorKnowledge", e.target.value)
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
                  handleFieldChange("audience", "weakAreas", e.target.value)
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
                  handleFieldChange("audience", "language", e.target.value)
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
                  handleFieldChange("style", "approach", e.target.value)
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
                    handleFieldChange(
                      "style",
                      "showDerivations",
                      e.target.checked,
                    )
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
                  handleFieldChange(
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
                  handleFieldChange("examFocus", "marksWeightage", e.target.value)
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
                  handleFieldChange(
                    "examFocus",
                    "previousYearQuestions",
                    e.target.value,
                  )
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
                  handleFieldChange(
                    "examFocus",
                    "frequentlyAskedTopics",
                    e.target.value,
                  )
                }
                placeholder="What sub-topics or question types appear repeatedly in exams?"
                maxLength={500}
                rows={3}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
              />
            </div>
          </div>
        </section>

        <section className="rounded-lg border border-amber-300 bg-amber-50 p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-xl font-semibold text-slate-900 flex items-center gap-2">
                <svg className="w-5 h-5 text-amber-700" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                Source Gap Questions
              </h2>
              <p className="mt-2 text-sm text-slate-600">
                The AI compares your sources for this topic and asks about genuine
                ambiguities. Answering these keeps the outline aligned with your intent.
              </p>
            </div>
            {gaps ? (
              <button
                type="button"
                onClick={handleClearGaps}
                disabled={detecting || saving}
                className="shrink-0 text-sm font-medium text-red-700 underline underline-offset-4 hover:text-red-800 disabled:cursor-not-allowed disabled:text-slate-400"
              >
                Clear all gap questions
              </button>
            ) : null}
          </div>

          <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <label
                htmlFor="gapTopic"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                Topic for gap detection
              </label>
              <input
                id="gapTopic"
                type="text"
                value={topic}
                onChange={(e: ChangeEvent<HTMLInputElement>) => {
                  setTopic(e.target.value);
                  setTopicTouched(true);
                  setGapError(null);
                }}
                placeholder="e.g., Gradient Descent"
                maxLength={300}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
              />
            </div>
            <button
              type="button"
              onClick={handleDetectGaps}
              disabled={detecting || saving || !topic.trim()}
              className="inline-flex items-center justify-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-400"
            >
              {detecting ? (
                <>
                  <Spinner />
                  Detecting gaps…
                </>
              ) : (
                "Detect Gaps"
              )}
            </button>
          </div>

          {gapError ? (
            <div
              role="alert"
              className="mt-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
            >
              {gapError}
            </div>
          ) : null}

          {gaps?.questions?.length ? (
            <div className="mt-6 space-y-5">
              {gaps.summary ? (
                <p className="text-sm italic text-slate-700">{gaps.summary}</p>
              ) : null}

              {gaps.questions.map((q, index) => {
                const answerKey = q.questionId ?? q.question;
                const inputId = `gap-answer-${q.questionId ?? index}`;
                const answer = gapAnswers[answerKey] ?? "";

                return (
                  <div
                    key={answerKey}
                    className="rounded-lg border border-slate-300 bg-white p-5"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex-1">
                        <p className="font-medium text-slate-900">{q.question}</p>
                        <p className="mt-1 text-xs text-slate-500">{q.why}</p>
                        {q.sourceEvidence.length > 0 ? (
                          <p className="mt-2 text-xs text-slate-500">
                            <span className="font-medium">Evidence:</span>{" "}
                            {q.sourceEvidence
                              .map((evidence, evidenceIndex) => `${evidenceIndex + 1}. ${evidence}`)
                              .join("; ")}
                          </p>
                        ) : null}
                      </div>
                      <span className="shrink-0 rounded bg-slate-100 px-2 py-0.5 text-xs font-medium capitalize text-slate-600">
                        {q.area.replace("_", " ")}
                      </span>
                    </div>

                    <div className="mt-4 space-y-2">
                      {q.options.length > 0 ? (
                        <div
                          className="flex flex-wrap gap-2"
                          role="group"
                          aria-label="Suggested answers"
                        >
                          {q.options.map((option) => {
                            const selected = answer === option;
                            return (
                              <button
                                key={option}
                                type="button"
                                aria-pressed={selected}
                                onClick={() => updateGapAnswer(answerKey, option)}
                                className={`rounded-md border px-3 py-1.5 text-left text-sm transition-colors ${
                                  selected
                                    ? "border-blue-700 bg-blue-700 text-white"
                                    : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                                }`}
                              >
                                {option}
                              </button>
                            );
                          })}
                        </div>
                      ) : null}

                      <label
                        htmlFor={inputId}
                        className="block text-sm font-medium text-slate-700"
                      >
                        Your answer
                        {q.options.length > 0 ? " or a custom response" : ""}
                      </label>
                      <input
                        id={inputId}
                        type="text"
                        value={answer}
                        maxLength={500}
                        onChange={(e: ChangeEvent<HTMLInputElement>) =>
                          updateGapAnswer(answerKey, e.target.value)
                        }
                        placeholder="Choose an option above or type your own answer."
                        className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="mt-5 rounded-md border border-dashed border-amber-300 bg-white/70 p-5 text-sm text-slate-600">
              {detecting
                ? "Scanning your sources for ambiguities…"
                : gaps?.summary
                  ? gaps.summary
                  : topic.trim()
                    ? "No gap questions yet. Select Detect Gaps to compare your sources."
                    : "Enter a topic above, then select Detect Gaps."}
            </div>
          )}
        </section>

        <div className="space-y-3 border-t border-slate-200 pt-4">
          <div aria-live="polite" className="space-y-2">
            {saveError ? (
              <div
                role="alert"
                className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
              >
                {saveError}
              </div>
            ) : null}
            {saveSucceeded ? (
              <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
                Intake saved. Your answers are stored with this project.
              </div>
            ) : null}
          </div>

          <div className="flex items-center justify-end gap-4">
            <Link
              href={`/projects/${projectId}`}
              className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100"
            >
              Cancel
            </Link>
            <button
              type="submit"
              disabled={saving || detecting}
              className="inline-flex items-center justify-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-400"
            >
              {saving ? (
                <>
                  <Spinner />
                  Saving…
                </>
              ) : (
                "Save Intake"
              )}
            </button>
          </div>
        </div>
      </form>
    </main>
  );
}
