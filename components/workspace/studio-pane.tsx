"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { Outline } from "@/lib/validation/outline-schema";
import type { DeckWithMeta } from "@/lib/validation/slide-schema";
import type { SlideGenerationProgress } from "@/lib/projects/progress";
import { SlideGenerationProgressView } from "./slide-generation-progress";
import { PaneCollapseButton } from "./layout";
import { GenerationErrorAlert, type WorkspaceError } from "./generation-error";
import { QuotaGateNotice } from "./quota-gate-notice";
import {
  quotaActionButtonLabel,
  quotaActionGate,
  type QuotaSnapshot,
} from "@/lib/limits/quota-display";

export type ActiveGeneration =
  | "generate-outline"
  | "regenerate-outline"
  | "generate-slides";

interface OutlineWithMeta extends Outline {
  id: string;
  approved: boolean;
  createdAt: string;
  generationProvider?: string | null;
  generationModel?: string | null;
}


interface StudioPaneProps {
  projectId: string;
  outline: OutlineWithMeta | null;
  deck: DeckWithMeta | null;
  deckHistory: Array<{ versionId: string; title: string; slideCount: number; createdAt: string; generationProvider?: string | null; generationModel?: string | null }>;
  onGenerateOutline: () => void;
  onRegenerateOutline: () => void;
  onLoadOutlineVersion: (outlineId: string) => void;
  onGenerateSlides: () => void;
  onLoadDeckVersion: (versionId: string) => void;
  activeGeneration: ActiveGeneration | null;
  slideProgress: SlideGenerationProgress | null;
  now: number;
  loadingVersion: string | null;
  loadingDeckVersion: string | null;
  error?: WorkspaceError | null;
  onRetry?: () => void;
  onDismissError?: () => void;
  onCollapse?: () => void;
  quota?: QuotaSnapshot | null;
  history: Array<{
    id: string;
    title: string;
    slideCount: number;
    approved: boolean;
    createdAt: string;
    generationProvider?: string | null;
    generationModel?: string | null;
  }>;
}

export function StudioPane({
  outline,
  deck,
  deckHistory,
  onGenerateOutline,
  onRegenerateOutline,
  onLoadOutlineVersion,
  onGenerateSlides,
  onLoadDeckVersion,
  activeGeneration,
  slideProgress,
  now,
  loadingVersion,
  loadingDeckVersion,
  error,
  onRetry,
  onDismissError,
  onCollapse,
  quota,
  history,
}: StudioPaneProps) {
  const busy = activeGeneration !== null;
  const generatingOutline = activeGeneration === "generate-outline";
  const regeneratingOutline = activeGeneration === "regenerate-outline";
  const generatingSlides = activeGeneration === "generate-slides";
  const outlineGate = quotaActionGate(quota, "outline");
  const slidesGate = quotaActionGate(quota, "ppt");
  const studioGate = outlineGate.blocked ? outlineGate : slidesGate;


  const [versionKind, setVersionKind] = useState<"decks" | "outlines">("decks");

  const generateOutlineLabel = generatingOutline
    ? "Generating outline…"
    : quotaActionButtonLabel(
        quota,
        "outline",
        outline ? "Regenerate outline" : "Generate outline",
      );
  const generateSlidesLabel = generatingSlides
    ? "Generating slides…"
    : quotaActionButtonLabel(
        quota,
        "ppt",
        deck ? "Regenerate slides" : "Generate slides",
      );
  const slidesHint = generatingSlides
    ? "Writing the deck in batches from your approved outline…"
    : !outline?.approved
      ? "Approve the outline first to unlock slide generation."
      : deck
        ? "Rebuilds the deck and keeps the old version in Versions."
        : null;

  const versions =
    versionKind === "decks"
      ? deckHistory.map((version) => ({
          id: version.versionId,
          title: version.title,
          slideCount: version.slideCount,
          createdAt: version.createdAt,
          approved: false,
          active: version.versionId === deck?.versionId,
          loading: loadingDeckVersion === version.versionId,
          onLoad: () => onLoadDeckVersion(version.versionId),
        }))
      : history.map((version) => ({
          id: version.id,
          title: version.title,
          slideCount: version.slideCount,
          createdAt: version.createdAt,
          approved: version.approved,
          active: version.id === outline?.id,
          loading: loadingVersion === version.id,
          onLoad: () => onLoadOutlineVersion(version.id),
        }));

  return (
    <div className="flex h-full flex-col bg-white">
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
        <h3 className="text-sm font-semibold text-slate-900">Studio</h3>
        {onCollapse && (
          <PaneCollapseButton
            side="right"
            label="Studio"
            onCollapse={onCollapse}
          />
        )}
      </div>

      {error ? (
        <GenerationErrorAlert
          error={error}
          onRetry={onRetry}
          retryDisabled={busy}
          onDismiss={onDismissError}
          className="m-4"
        />
      ) : null}

      <div className="flex-1 space-y-6 overflow-y-auto p-4">
        <section className="space-y-2">
          <h4 className="text-sm font-semibold text-slate-900">Generate</h4>

          {outlineGate.blocked || slidesGate.blocked ? (
            <QuotaGateNotice gate={studioGate} />
          ) : null}

          <Button
            variant={outline ? "secondary" : "primary"}
            className="w-full"
            onClick={outline ? onRegenerateOutline : onGenerateOutline}
            disabled={busy || outlineGate.blocked}
            loading={generatingOutline || regeneratingOutline}
          >
            {regeneratingOutline ? "Regenerating outline…" : generateOutlineLabel}
          </Button>

          <Button
            variant={deck ? "secondary" : "primary"}
            className="w-full"
            onClick={onGenerateSlides}
            disabled={!outline?.approved || busy || slidesGate.blocked}
            loading={generatingSlides}
          >
            {generateSlidesLabel}
          </Button>

          {slidesHint ? (
            <p className="text-xs text-slate-600">{slidesHint}</p>
          ) : null}

          {generatingSlides && slideProgress ? (
            <SlideGenerationProgressView progress={slideProgress} now={now} />
          ) : null}
        </section>

        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-semibold text-slate-900">Versions</h4>
            <div
              role="tablist"
              aria-label="Version type"
              className="inline-flex rounded-md border border-slate-300 p-0.5 text-xs"
            >
              {(["decks", "outlines"] as const).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  role="tab"
                  aria-selected={versionKind === kind}
                  onClick={() => setVersionKind(kind)}
                  className={`min-h-7 rounded px-2 py-1 font-medium capitalize pointer-coarse:min-h-11 ${
                    versionKind === kind
                      ? "bg-slate-900 text-white"
                      : "text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  {kind} (
                  {kind === "decks" ? deckHistory.length : history.length})
                </button>
              ))}
            </div>
          </div>

          {versions.length === 0 ? (
            <p className="py-4 text-sm text-slate-600">
              {versionKind === "decks"
                ? "No decks yet. Generate slides from an approved outline."
                : "No outlines yet. Generate your first outline."}
            </p>
          ) : (
            <ul className="divide-y divide-slate-200 rounded-lg border border-slate-300">
              {versions.map((version, index) => (
                <li
                  key={version.id}
                  className={`flex items-center justify-between gap-3 px-3 py-2 ${
                    version.active ? "bg-blue-50" : ""
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-slate-900">
                      Version {versions.length - index}
                      <span className="font-normal text-slate-600">
                        {", "}
                        {new Date(version.createdAt).toLocaleString(undefined, {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })}
                      </span>
                    </p>
                    <p
                      className="line-clamp-2 break-words text-xs text-slate-600"
                      title={version.title}
                    >
                      {[
                        version.title,
                        version.slideCount > 0
                          ? `${version.slideCount} slides`
                          : null,
                        version.approved ? "Approved" : null,
                      ]
                        .filter(Boolean)
                        .join(" \u00b7 ")}
                    </p>
                  </div>
                  {version.active ? (
                    <span className="shrink-0 text-xs font-medium text-blue-700">
                      Active
                    </span>
                  ) : (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={version.onLoad}
                      loading={version.loading}
                      disabled={version.loading}
                    >
                      Load
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}