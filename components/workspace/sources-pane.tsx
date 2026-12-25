"use client";

import { useState, useEffect } from "react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { LoadingState } from "@/components/ui/loading-state";
import { hashFile } from "@/lib/sources/file-hash";
import { AddSourcePanel } from "./add-source-panel";
import { PaneCollapseButton } from "./layout";
import { SourceCard } from "./source-card";
import { UploadQueueList } from "./upload-queue-list";
import { useSources } from "./use-sources";
import { useUploadQueue } from "./use-upload-queue";
import {
  quotaActionGate,
  type QuotaSnapshot,
} from "@/lib/limits/quota-display";
import type {
  ProjectSummary,
  SourceSummary,
} from "@/lib/projects/types";

interface SourcesPaneProps {
  projectId: string;
  project: ProjectSummary | null;
  onSourcesChange?: (sources: SourceSummary[]) => void;
  onCollapse?: () => void;
  quota?: QuotaSnapshot | null;
  onQuotaRefresh?: () => void;
}

export function SourcesPane({
  projectId,
  project,
  onSourcesChange,
  onCollapse,
  quota,
  onQuotaRefresh,
}: SourcesPaneProps) {
  const {
    authLoading,
    sources,
    loading,
    pageError,
    actionError,
    setActionError,
    pendingAction,
    hasProcessing,
    liveWarning,
    reload,
    upsertSource,
    sendSourceForm,
    sendSourceJson,
    submitSource,
    removeSource,
  } = useSources({ projectId, onSourcesChange, onQuotaRefresh });
  const {
    uploadQueue,
    queueRunning,
    hasActiveUpload,
    runUploadQueue,
    clearFinishedUploads,
  } = useUploadQueue({
    sendSourceForm,
    sendSourceJson,
    upsertSource,
    onQuotaRefresh,
    onFinished: reload,
  });

  const [now, setNow] = useState(() => Date.now());

  const sourceGate = quotaActionGate(quota, "source");
  useEffect(() => {
    if (!hasProcessing && !hasActiveUpload) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [hasProcessing, hasActiveUpload]);

  const handleResumeFile = async (
    event: React.ChangeEvent<HTMLInputElement>,
    source: SourceSummary,
  ) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setActionError(null);
    const hash = await hashFile(file);
    const sameFile = source.fileHash
      ? hash === source.fileHash
      : file.name === (source.fileName ?? source.name);
    if (!sameFile) {
      setActionError(
        `Choose the same file to resume: ${source.fileName ?? source.name}.`,
      );
      return;
    }
    await runUploadQueue([file]);
  };

  const [pendingRemove, setPendingRemove] = useState<{
    source: SourceSummary;
    chunkLabel: string;
  } | null>(null);

  const handleRemoveSource = (source: SourceSummary) => {
    const chunkLabel = `${source.chunkCount} embedded ${
      source.chunkCount === 1 ? "chunk" : "chunks"
    }`;

    setPendingRemove({ source, chunkLabel });
  };

  const handleReprocess = async (source: SourceSummary) => {
    if (sourceGate.blocked) {
      setActionError(sourceGate.message ?? "Reprocessing sources is unavailable.");
      return;
    }
    if (!source.url || (source.type !== "youtube" && source.type !== "article")) {
      setActionError(
        "Upload this file again to reprocess it. Uploaded file contents are not stored on the server.",
      );
      return;
    }

    const formData = new FormData();
    formData.append("type", source.type);
    formData.append("url", source.url);
    formData.append("sourceId", source.id);

    await submitSource(formData, `retry-${source.id}`);
  };

  const busy = pendingAction !== null || queueRunning;

  if (authLoading || (loading && !project)) {
    return (
      <div className="flex flex-col h-full">
        <div className="px-4 py-3 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">Sources</h3>
        </div>
        <div className="flex-1 flex items-center justify-center">
          <LoadingState label="Loading project…" />
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full bg-white">
      <ConfirmDialog
        open={pendingRemove !== null}
        title="Remove source"
        description={
          pendingRemove
            ? `Remove "${pendingRemove.source.name}" and its ${pendingRemove.chunkLabel}? This cannot be undone.`
            : ""
        }
        confirmLabel="Remove source"
        onCancel={() => setPendingRemove(null)}
        onConfirm={() => {
          if (!pendingRemove) return;
          setPendingRemove(null);
          void removeSource(pendingRemove.source);
        }}
      />
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-200">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <svg className="w-5 h-5 text-slate-500" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 19.5A2.5 2.5 0 016.5 17H20" />
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6.5 2H20v20H6.5A2.5 2.5 0 014 19.5v-15A2.5 2.5 0 016.5 2z" />
          </svg>
          Sources
          <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
            {sources.length}
          </span>
        </h3>
        {onCollapse && (
          <PaneCollapseButton
            side="left"
            label="Sources"
            onCollapse={onCollapse}
          />
        )}
      </div>

      {pageError ? (
        <div
          role="alert"
          className="m-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          <p>{pageError}</p>
          <button
            type="button"
            onClick={reload}
            className="mt-3 font-medium underline underline-offset-4"
          >
            Try again
          </button>
        </div>
      ) : null}

      {actionError ? (
        <div
          role="alert"
          className="m-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          {actionError}
        </div>
      ) : null}

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        <section aria-label="Add sources">
          <AddSourcePanel
            sourceCount={sources.length}
            quota={quota}
            sourceGate={sourceGate}
            busy={busy}
            queueRunning={queueRunning}
            pendingAction={pendingAction}
            onError={setActionError}
            onUploadFiles={runUploadQueue}
            onSubmitSource={submitSource}
          />

          <UploadQueueList
            items={uploadQueue}
            now={now}
            running={queueRunning}
            onClearFinished={clearFinishedUploads}
          />
        </section>

        <section>
          <div className="mb-2 flex items-baseline justify-between gap-4">
            <h4 className="text-sm font-semibold text-slate-900">Your sources</h4>
            {liveWarning ? (
              <span className="text-xs font-medium text-amber-700">{liveWarning}</span>
            ) : null}
          </div>

          {!loading && sources.length === 0 ? (
            <div className="rounded-md border border-dashed border-slate-300 px-4 py-6 text-sm text-slate-500 text-center">
              No sources added yet. Upload a document or add a YouTube or article link above.
            </div>
          ) : (
            <ul className="divide-y divide-slate-200 rounded-lg border border-slate-300">
              {sources.map((source) => (
                <SourceCard
                  key={source.id}
                  source={source}
                  now={now}
                  pendingAction={pendingAction}
                  gateBlocked={sourceGate.blocked}
                  queueRunning={queueRunning}
                  busy={busy}
                  onResumeFile={(event, item) => void handleResumeFile(event, item)}
                  onReprocess={() => void handleReprocess(source)}
                  onRemove={(item) => void handleRemoveSource(item)}
                />
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
