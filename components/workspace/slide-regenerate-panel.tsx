"use client";

import { Spinner } from "@/components/ui/spinner";
import { FREE_LIMIT_ZERO_CODE } from "@/config/limit-copy";
import {
  quotaActionButtonLabel,
  type QuotaActionGate,
  type QuotaSnapshot,
} from "@/lib/limits/quota-display";
import { GenerationErrorAlert, type WorkspaceError } from "./generation-error";
import { QuotaGateNotice } from "./quota-gate-notice";

export const MAX_INSTRUCTION_LENGTH = 600;

interface SlideRegeneratePanelProps {
  instruction: string;
  onInstructionChange: (value: string) => void;
  regenerating: boolean;
  regenError: WorkspaceError | null;
  regenNotice: string | null;
  regenGate: QuotaActionGate;
  quota?: QuotaSnapshot | null;
  onRegenerate: () => void;
}

export function SlideRegeneratePanel({
  instruction,
  onInstructionChange,
  regenerating,
  regenError,
  regenNotice,
  regenGate,
  quota,
  onRegenerate,
}: SlideRegeneratePanelProps) {
  return (
      <section className="rounded-lg border border-slate-200 bg-white p-4">
        <h3 className="text-sm font-semibold text-slate-900">
          Regenerate this slide
        </h3>
        <p className="mt-0.5 text-xs text-slate-500">
          Describe the change. The slide keeps its position and
          visuals; citations are checked against the stored sources.
        </p>
        {regenGate.blocked ? (
          <QuotaGateNotice gate={regenGate} className="mt-2" />
        ) : null}
        <textarea
          value={instruction}
          onChange={(event) => onInstructionChange(event.target.value)}
          maxLength={MAX_INSTRUCTION_LENGTH}
          rows={3}
          aria-label="Regeneration instruction"
          placeholder="e.g., Explain the mechanism in simpler terms and add one exam example."
          className="mt-2 w-full rounded-md border border-slate-300 px-3 py-2 text-sm leading-relaxed text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
        />
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-slate-600">
            {instruction.length}/{MAX_INSTRUCTION_LENGTH}
          </span>
          <button
            type="button"
            onClick={onRegenerate}
            disabled={!instruction.trim() || regenerating || regenGate.blocked}
            className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600"
          >
            {regenerating ? (
              <>
                <Spinner className="h-3.5 w-3.5" />
                Regenerating…
              </>
            ) : (
              quotaActionButtonLabel(
                quota,
                "regen",
                "Regenerate with instruction",
              )
            )}
          </button>
        </div>
    
        {regenError && (
          <GenerationErrorAlert
            error={regenError}
            onRetry={
              regenError.code === FREE_LIMIT_ZERO_CODE
                ? undefined
                : onRegenerate
            }
            retryDisabled={regenerating || !instruction.trim()}
            compact
            className="mt-2"
          />
        )}
        {regenNotice && (
          <p
            role="status"
            className="mt-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800"
          >
            {regenNotice}
          </p>
        )}
      </section>
  );
}
