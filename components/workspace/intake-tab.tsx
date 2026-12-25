"use client";

import { Spinner } from "@/components/ui/spinner";
import { GapQuestions } from "./gap-questions";
import { IntakeFields } from "./intake-fields";
import { IntakeSkeleton } from "./intake-skeleton";
import { useIntake, type IntakeTabProps } from "./use-intake";

export function IntakeTab({
  projectId,
  onSave,
  onGapsChange,
  quota,
  onQuotaRefresh,
}: IntakeTabProps) {
  const form = useIntake({ projectId, onSave, onGapsChange, quota, onQuotaRefresh });
  const { intake, saving, detecting, saveError, saveSucceeded } = form;

  if (form.loading) return <IntakeSkeleton />;

  return (
    <form onSubmit={form.handleSave} className="flex h-full flex-col">
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-4">
        {form.error ? (
        <div
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          {form.error}
        </div>
      ) : null}

        <IntakeFields intake={intake} onChange={form.handleFieldChange} />
        <GapQuestions form={form} quota={quota} />
      </div>

      <div className="shrink-0 border-t border-slate-200 bg-white px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div aria-live="polite" className="min-w-0 flex-1 space-y-1">
            {saveError ? (
              <p role="alert" className="text-sm text-red-700">
                {saveError}
              </p>
            ) : null}
            {saveSucceeded ? (
              <p className="text-sm text-emerald-700">
                Intake saved with this project.
              </p>
            ) : null}
          </div>
          <button
            type="submit"
            disabled={saving || detecting}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600"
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
  );
}
