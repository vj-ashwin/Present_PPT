import type { ChangeEvent } from "react";
import { Spinner } from "@/components/ui/spinner";
import {
  quotaActionButtonLabel,
  type QuotaSnapshot,
} from "@/lib/limits/quota-display";
import { GenerationErrorAlert } from "./generation-error";
import { QuotaGateNotice } from "./quota-gate-notice";
import type { IntakeForm } from "./use-intake";

interface GapQuestionsProps {
  form: IntakeForm;
  quota?: QuotaSnapshot | null;
}

/** Questions about ambiguities in the sources, with their answers. */
export function GapQuestions({
  form: {
    gaps,
    gapGate,
    gapError,
    gapErrorRetry,
    gapAnswers,
    detecting,
    saving,
    topic,
    changeTopic,
    updateGapAnswer,
    handleDetectGaps,
    handleClearGaps,
  },
  quota,
}: GapQuestionsProps) {
  return (
    <section className="rounded-lg border border-amber-300 bg-amber-50 p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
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
            className="shrink-0 text-sm font-medium text-red-700 underline underline-offset-4 hover:text-red-800 disabled:cursor-not-allowed disabled:text-slate-600"
          >
            Clear all gap questions
          </button>
        ) : null}
      </div>

      <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex-1">
          <label htmlFor="gapTopic" className="block text-sm font-medium text-slate-700 mb-1">
            Topic for gap detection
          </label>
          <input
            id="gapTopic"
            type="text"
            value={topic}
            onChange={(e: ChangeEvent<HTMLInputElement>) =>
              changeTopic(e.target.value)
            }
            placeholder="e.g., Gradient Descent"
            maxLength={300}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
          />
        </div>
        <button
          type="button"
          onClick={handleDetectGaps}
          disabled={detecting || saving || !topic.trim() || gapGate.blocked}
          className="inline-flex items-center justify-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600"
        >
          {detecting ? (
            <>
              <Spinner />
              Detecting gaps…
            </>
          ) : (
            quotaActionButtonLabel(quota, "aiCall", "Detect Gaps")
          )}
        </button>
      </div>

      {gapGate.blocked ? (
        <QuotaGateNotice gate={gapGate} className="mt-4" />
      ) : null}

      {gapError ? (
        <GenerationErrorAlert
          error={gapError}
          onRetry={
            gapErrorRetry === "detect"
              ? () => void handleDetectGaps()
              : gapErrorRetry === "clear"
                ? () => void handleClearGaps()
                : undefined
          }
          retryDisabled={
            detecting ||
            saving ||
            (gapErrorRetry === "detect" && !topic.trim())
          }
          className="mt-4"
        />
      ) : null}

      {gaps?.questions?.length ? (
        <div className="mt-6 space-y-4">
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

                  <label htmlFor={inputId} className="block text-sm font-medium text-slate-700">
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
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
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
  );
}
