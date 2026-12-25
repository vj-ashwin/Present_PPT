"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FREE_LIMIT_ZERO_CODE } from "@/config/limit-copy";
import { apiFetch, ApiClientError } from "@/lib/api/client";
import type { quotaActionGate } from "@/lib/limits/quota-display";
import { SlideDeckSchema, type Slide } from "@/lib/validation/slide-schema";
import { messageError, toWorkspaceError, type WorkspaceError } from "./generation-error";
import type { useDeckEditor } from "./use-deck-editor";

interface SlideRegenerationOptions {
  projectId: string;
  selectedSlide: Slide | null;
  regenGate: ReturnType<typeof quotaActionGate>;
  editor: Pick<
    ReturnType<typeof useDeckEditor>,
    "saveCurrentDeck" | "enqueue" | "adoptRevision" | "applyRegeneratedSlide"
  >;
  onQuotaRefresh?: () => void;
}

/** Rewrites one slide from a teacher instruction. */
export function useSlideRegeneration({
  projectId,
  selectedSlide,
  regenGate,
  editor,
  onQuotaRefresh,
}: SlideRegenerationOptions) {
  const router = useRouter();
  const { saveCurrentDeck, enqueue, adoptRevision, applyRegeneratedSlide } = editor;
  const [instruction, setInstruction] = useState("");
  const [regenerating, setRegenerating] = useState(false);
  const [regenError, setRegenError] = useState<WorkspaceError | null>(null);
  const [regenNotice, setRegenNotice] = useState<string | null>(null);

  const reset = () => {
    setInstruction("");
    setRegenError(null);
    setRegenNotice(null);
  };

  const handleRegenerate = async () => {
    if (!selectedSlide || !instruction.trim() || regenerating) return;
    if (regenGate.blocked) {
      setRegenError({
        message: regenGate.message ?? "Slide regeneration is unavailable.",
        code: regenGate.zero ? FREE_LIMIT_ZERO_CODE : "QUOTA_EXCEEDED",
      });
      return;
    }

    const targetId = selectedSlide.id;
    setRegenerating(true);
    setRegenError(null);
    setRegenNotice(null);

    try {
      const saved = await saveCurrentDeck();
      if (!saved) {
        setRegenError(
          messageError("Your edits could not be saved. Fix the save error before regenerating."),
        );
        return;
      }

      const data = await enqueue(async () => {
        const response = await apiFetch(`/api/projects/${projectId}/slides`, {
          method: "PUT",
          body: JSON.stringify({
            action: "regenerate-slide",
            slideId: targetId,
            instruction: instruction.trim(),
          }),
        });
        const body = (await response.json()) as {
          deck?: unknown;
          provider?: string;
          model?: string;
          passagesUsed?: number;
        };
        adoptRevision((body.deck as { revision?: number } | undefined)?.revision);
        return body;
      });

      const parsed = SlideDeckSchema.safeParse(data.deck);
      if (!parsed.success) {
        throw new Error("The regenerated deck response was invalid.");
      }

      const regeneratedSlide = parsed.data.slides.find(
        (slide) => slide.id === targetId,
      );
      if (!regeneratedSlide) {
        throw new Error("The regenerated slide was missing from the response.");
      }

      applyRegeneratedSlide(regeneratedSlide, parsed.data.slides);
      setInstruction("");

      const providerLabel =
        data.provider && data.model
          ? ` with ${data.provider} (${data.model})`
          : "";
      setRegenNotice(
        `Slide regenerated${providerLabel} from ${data.passagesUsed ?? 0} source passages.`,
      );
      onQuotaRefresh?.();
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 401) {
        router.replace("/signin");
        return;
      }
      const workspaceError = toWorkspaceError(error, "Failed to regenerate slide.");
      setRegenError(workspaceError);
      if (
        workspaceError.code === FREE_LIMIT_ZERO_CODE ||
        workspaceError.code === "QUOTA_EXCEEDED"
      ) {
        onQuotaRefresh?.();
      }
    } finally {
      setRegenerating(false);
    }
  };

  return {
    instruction,
    setInstruction,
    regenerating,
    regenError,
    regenNotice,
    reset,
    handleRegenerate,
  };
}
