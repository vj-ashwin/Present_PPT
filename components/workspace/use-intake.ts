"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useRequireAuth } from "@/components/ui/use-auth";
import { FREE_LIMIT_ZERO_CODE } from "@/config/limit-copy";
import { apiFetch, ApiClientError } from "@/lib/api/client";
import { quotaActionGate, type QuotaSnapshot } from "@/lib/limits/quota-display";
import {
  buildIntakePayload,
  type IntakeDraft,
} from "@/lib/validation/intake-payload";
import {
  TeacherIntakeSchema,
  GapDetectionSchema,
  type GapQuestion,
} from "@/lib/validation/intake-schema";
import { messageError, toWorkspaceError, type WorkspaceError } from "./generation-error";

export type IntakeSection = "context" | "audience" | "style" | "examFocus";

export type LoadedGaps = {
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

export interface IntakeTabProps {
  projectId: string;
  onSave?: () => void;
  onGapsChange?: (gaps: LoadedGaps | null) => void;
  quota?: QuotaSnapshot | null;
  onQuotaRefresh?: () => void;
}

/** Loads, edits, and saves the intake, and detects gaps in the sources. */
export function useIntake({
  projectId,
  onSave,
  onGapsChange,
  quota,
  onQuotaRefresh,
}: IntakeTabProps) {
  const router = useRouter();
  const { user, loading: authLoading } = useRequireAuth();

  const [intake, setIntake] = useState<IntakeDraft | null>(null);
  const [gaps, setGaps] = useState<LoadedGaps | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [gapError, setGapError] = useState<WorkspaceError | null>(null);
  const [gapErrorRetry, setGapErrorRetry] = useState<"detect" | "clear" | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSucceeded, setSaveSucceeded] = useState(false);
  const [gapAnswers, setGapAnswers] = useState<Record<string, string>>({});
  const [topic, setTopic] = useState("");
  const [topicTouched, setTopicTouched] = useState(false);
  const gapGate = quotaActionGate(quota, "aiCall");

  useEffect(() => {
    if (authLoading || !user || !projectId) return;

    let cancelled = false;

    const loadIntake = async () => {
      setLoading(true);
      setError(null);
      setGapError(null);
      setGapErrorRetry(null);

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
            onGapsChange?.(parsed.data);
          } else {
            setGaps(null);
            setGapError(messageError("Saved gap questions could not be read. Detect them again."));
            setGapErrorRetry(null);
          }
        } else {
          setGaps(null);
          onGapsChange?.(null);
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
  }, [authLoading, projectId, router, user, onGapsChange]);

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
      setGapErrorRetry(null);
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
        throw new Error("The server did not confirm that the intake was saved. Try again.");
      }

      setIntake(payload);
      setSaveSucceeded(true);
      onSave?.();
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace("/signin");
        return;
      }
      setSaveError(err instanceof Error ? err.message : "Failed to save intake.");
    } finally {
      setSaving(false);
    }
  };

  const handleDetectGaps = async () => {
    const trimmedTopic = topic.trim();

    if (!trimmedTopic) {
      setGapError(messageError("Enter a topic or unit/chapter first to detect gaps."));
      setGapErrorRetry(null);
      return;
    }

    if (detecting || saving) return;

    if (gapGate.blocked) {
      setGapError({
        message: gapGate.message ?? "Gap detection is unavailable.",
        code: gapGate.zero ? FREE_LIMIT_ZERO_CODE : "QUOTA_EXCEEDED",
      });
      setGapErrorRetry(null);
      return;
    }

    setGapError(null);
    setGapErrorRetry(null);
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
      onGapsChange?.(parsed.data);
      onQuotaRefresh?.();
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
      const workspaceError = toWorkspaceError(err, "Failed to detect gaps.");
      setGapError(workspaceError);
      if (
        workspaceError.code === FREE_LIMIT_ZERO_CODE ||
        workspaceError.code === "QUOTA_EXCEEDED"
      ) {
        onQuotaRefresh?.();
      }
      setGapErrorRetry(
        workspaceError.code === FREE_LIMIT_ZERO_CODE ? null : "detect",
      );
    } finally {
      setDetecting(false);
    }
  };

  const handleClearGaps = async () => {
    if (detecting || saving) return;

    setGapError(null);
    setGapErrorRetry(null);

    try {
      await apiFetch(`/api/projects/${projectId}/intake`, {
        method: "PUT",
        body: JSON.stringify({ action: "clear-gaps" }),
      });
      setGaps(null);
      onGapsChange?.(null);
      setGapAnswers({});
      setSaveSucceeded(false);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        router.replace("/signin");
        return;
      }
      setGapError(toWorkspaceError(err, "Failed to clear gaps."));
      setGapErrorRetry("clear");
    }
  };

  const changeTopic = (value: string) => {
    setTopic(value);
    setTopicTouched(true);
    setGapError(null);
    setGapErrorRetry(null);
  };

  return {
    loading: authLoading || loading,
    intake,
    error,
    saving,
    saveError,
    saveSucceeded,
    handleFieldChange,
    handleSave,
    gaps,
    gapGate,
    gapError,
    gapErrorRetry,
    gapAnswers,
    detecting,
    topic,
    changeTopic,
    updateGapAnswer,
    handleDetectGaps,
    handleClearGaps,
  };
}

export type IntakeForm = ReturnType<typeof useIntake>;
