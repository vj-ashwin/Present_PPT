"use client";

import { useState, useEffect, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { LoadingState } from "@/components/ui/loading-state";
import { Spinner } from "@/components/ui/spinner";
import SourceStatusBadge from "@/components/ui/source-status-badge";
import { useRequireAuth } from "@/components/ui/use-auth";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import {
  embeddingPercent,
  embeddingProviderLabel,
  estimateRemainingSeconds,
  formatRemainingSeconds,
  processingStageLabel,
  sourcePartsLabel,
} from "@/lib/projects/progress";
import {
  DIRECT_FILE_MAX_BYTES,
  SOURCE_MAX_FILE_BYTES,
} from "@/lib/sources/upload-limits";
import { splitFileForUpload } from "@/lib/sources/client-file-splitter";
import { PaneCollapseButton } from "./layout";
import { QuotaGateNotice } from "./quota-gate-notice";
import {
  quotaActionButtonLabel,
  quotaActionGate,
  type QuotaSnapshot,
} from "@/lib/limits/quota-display";
import type {
  ProjectSummary,
  SourceSummary,
  SourceType,
} from "@/lib/projects/types";

const FILE_TYPES: Record<string, Extract<SourceType, "pdf" | "docx" | "pptx">> = {
  pdf: "pdf",
  docx: "docx",
  pptx: "pptx",
};

const SOURCE_TYPE_LABELS: Record<SourceType, string> = {
  pdf: "PDF",
  docx: "DOCX",
  pptx: "PPTX",
  youtube: "YouTube",
  article: "Article",
};

const FILE_MIME_TYPES: Record<FileSourceType, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

type FileSourceType = Extract<SourceType, "pdf" | "docx" | "pptx">;
type UploadStage =
  | "waiting"
  | "splitting"
  | "uploading"
  | "finalizing"
  | "done"
  | "failed";

interface UploadQueueItem {
  id: string;
  fileName: string;
  fileSize: number;
  type: FileSourceType | null;
  fileIndex: number;
  fileCount: number;
  stage: UploadStage;
  totalParts: number | null;
  partsCompleted: number;
  startedAt: number | null;
  error: string | null;
}

function fileSourceType(file: File): FileSourceType | null {
  const extension = file.name.toLowerCase().split(".").pop() ?? "";
  return FILE_TYPES[extension] ?? null;
}

function formatFileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Blob accepts only ArrayBuffer-backed views; splitter bytes are generic. */
function bytesToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function isActiveUploadStage(stage: UploadStage): boolean {
  return (
    stage === "waiting" ||
    stage === "splitting" ||
    stage === "uploading" ||
    stage === "finalizing"
  );
}

function uploadRemainingSeconds(
  item: UploadQueueItem,
  nowMs: number,
): number | null {
  if (!item.startedAt || !item.totalParts || item.totalParts <= 1) return null;
  if (item.partsCompleted <= 0 || item.partsCompleted >= item.totalParts) {
    return null;
  }

  const elapsedMs = nowMs - item.startedAt;
  if (elapsedMs <= 0) return null;

  const millisecondsPerPart = elapsedMs / item.partsCompleted;
  const remainingParts = item.totalParts - item.partsCompleted;

  return Math.max(
    1,
    Math.ceil((millisecondsPerPart * remainingParts) / 1000),
  );
}

function uploadStatusText(item: UploadQueueItem, nowMs: number): string {
  const fileLabel = `File ${item.fileIndex} of ${item.fileCount}`;

  if (item.stage === "waiting") {
    return `${fileLabel} • Waiting in queue`;
  }

  if (item.stage === "splitting") {
    const typeLabel = item.type ? SOURCE_TYPE_LABELS[item.type] : "File";
    return `${fileLabel} • Splitting ${typeLabel} in the browser…`;
  }

  if (item.stage === "uploading") {
    const partLabel =
      item.totalParts && item.totalParts > 1
        ? `Part ${Math.min(item.partsCompleted + 1, item.totalParts)} of ${item.totalParts}`
        : "Uploading document…";
    const remainingSeconds = uploadRemainingSeconds(item, nowMs);
    return [
      fileLabel,
      partLabel,
      remainingSeconds !== null
        ? formatRemainingSeconds(remainingSeconds)
        : null,
    ]
      .filter(Boolean)
      .join(" • ");
  }

  if (item.stage === "finalizing") {
    return `${fileLabel} • Finalizing source…`;
  }

  if (item.stage === "done") {
    return `${fileLabel} • Added to project`;
  }

  return `${fileLabel} • Upload failed`;
}

function isSourceBody(value: unknown): value is { source: SourceSummary } {
  if (!value || typeof value !== "object" || !("source" in value)) {
    return false;
  }
  const source = (value as { source?: unknown }).source;
  return (
    !!source &&
    typeof source === "object" &&
    "id" in source &&
    typeof source.id === "string"
  );
}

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
  const router = useRouter();
  const { user, loading: authLoading } = useRequireAuth();

  const [sources, setSources] = useState<SourceSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [progressWarning, setProgressWarning] = useState<string | null>(null);

  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [uploadQueue, setUploadQueue] = useState<UploadQueueItem[]>([]);
  const [queueRunning, setQueueRunning] = useState(false);
  const [youTubeUrl, setYouTubeUrl] = useState("");
  const [articleUrl, setArticleUrl] = useState("");
  const [addMethod, setAddMethod] = useState<"file" | "youtube" | "article">(
    "file",
  );
  // Keep the add form out of the way once a project has sources; it is a
  // secondary action, not the main content of the pane.
  const [addSourceOpen, setAddSourceOpen] = useState(false);

  const sourceGate = quotaActionGate(quota, "source");
  const addSourceIdleLabel =
    sources.length === 0 ? "Add your first source" : "Add another source";
  const addSourceButtonLabel = quotaActionButtonLabel(
    quota,
    "source",
    addSourceIdleLabel,
  );

  const hasProcessing = sources.some((source) => source.status === "processing");
  const hasActiveUpload = uploadQueue.some((item) =>
    isActiveUploadStage(item.stage),
  );
  const shouldPoll = hasProcessing || pendingAction !== null;

  useEffect(() => {
    if (authLoading || !user || !projectId || !shouldPoll) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const poll = async () => {
      try {
        const response = await apiFetch(`/api/projects/${projectId}/sources`);
        const body = (await response.json()) as { sources?: SourceSummary[] };

        if (cancelled) return;
        if (body.sources) {
          setSources(body.sources);
          onSourcesChange?.(body.sources);
          setProgressWarning(null);
        }
      } catch (error) {
        if (cancelled) return;

        if (error instanceof ApiClientError && error.status === 401) {
          cancelled = true;
          router.replace("/signin");
          return;
        }

        setProgressWarning("Live progress is temporarily unavailable. Retrying…");
      } finally {
        if (!cancelled) {
          timer = setTimeout(() => void poll(), 1500);
        }
      }
    };

    timer = setTimeout(() => void poll(), 800);

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [authLoading, projectId, router, shouldPoll, user, onSourcesChange]);

  useEffect(() => {
    if (!hasProcessing && !hasActiveUpload) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [hasProcessing, hasActiveUpload]);

  useEffect(() => {
    if (authLoading || !user || !projectId) return;

    let cancelled = false;

    const loadProject = async () => {
      setLoading(true);
      setPageError(null);

      try {
        const [projectResponse, sourcesResponse] = await Promise.all([
          apiFetch(`/api/projects/${projectId}`),
          apiFetch(`/api/projects/${projectId}/sources`),
        ]);

        const projectBody = (await projectResponse.json()) as {
          project?: ProjectSummary;
        };
        const sourcesBody = (await sourcesResponse.json()) as {
          sources?: SourceSummary[];
        };

        if (cancelled) return;

        if (!projectBody.project) {
          throw new Error("The project response was incomplete.");
        }

        setSources(sourcesBody.sources ?? []);
        onSourcesChange?.(sourcesBody.sources ?? []);
      } catch (error) {
        if (cancelled) return;

        if (error instanceof ApiClientError && error.status === 401) {
          router.replace("/signin");
          return;
        }

        setPageError(
          error instanceof Error
            ? error.message
            : "The project could not be loaded.",
        );
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void loadProject();

    return () => {
      cancelled = true;
    };
  }, [authLoading, projectId, reloadKey, router, user, onSourcesChange]);

  const upsertSource = (source: SourceSummary) => {
    setSources((current) => [
      source,
      ...current.filter((item) => item.id !== source.id),
    ]);
  };

  const updateUploadItem = (id: string, patch: Partial<UploadQueueItem>) => {
    setUploadQueue((current) =>
      current.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    );
  };

  const failAction = (error: unknown) => {
    if (error instanceof ApiClientError) {
      if (isSourceBody(error.body)) {
        upsertSource(error.body.source);
      }
      if (error.status === 401) {
        router.replace("/signin");
      }
      if (
        error.code === "FREE_LIMIT_ZERO" ||
        error.code === "QUOTA_EXCEEDED"
      ) {
        onQuotaRefresh?.();
      }
    }

    setActionError(
      error instanceof Error ? error.message : "The source could not be added.",
    );
  };

  const sendSourceForm = async (formData: FormData): Promise<SourceSummary> => {
    const response = await apiFetch(`/api/projects/${projectId}/sources`, {
      method: "POST",
      body: formData,
    });
    const body = (await response.json()) as { source?: SourceSummary };

    if (!body.source) {
      throw new Error("The server did not return the processed source.");
    }

    return body.source;
  };

  const sendSourceJson = async (
    payload: Record<string, unknown>,
  ): Promise<SourceSummary> => {
    const response = await apiFetch(`/api/projects/${projectId}/sources`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    const body = (await response.json()) as { source?: SourceSummary };

    if (!body.source) {
      throw new Error("The server did not return the processed source.");
    }

    return body.source;
  };

  const submitSource = async (formData: FormData, pendingName: string) => {
    setPendingAction(pendingName);
    setActionError(null);

    try {
      const source = await sendSourceForm(formData);
      upsertSource(source);
      onQuotaRefresh?.();
      return source;
    } catch (error) {
      failAction(error);
      return null;
    } finally {
      setPendingAction(null);
    }
  };

  const queueErrorMessage = (error: unknown): string => {
    if (error instanceof ApiClientError && error.status === 401) {
      router.replace("/signin");
    }
    return error instanceof Error
      ? error.message
      : "This file could not be added.";
  };

  const uploadQueueFile = async (
    file: File,
    item: UploadQueueItem,
  ): Promise<void> => {
    const type = fileSourceType(file);

    if (!type) {
      throw new Error("Only PDF, DOCX, and PPTX files are supported.");
    }
    if (file.size === 0) {
      throw new Error("This file is empty.");
    }
    if (file.size > SOURCE_MAX_FILE_BYTES) {
      throw new Error("Files must be 100 MB or smaller.");
    }

    updateUploadItem(item.id, {
      startedAt: item.startedAt ?? Date.now(),
      type,
      stage: "splitting",
      error: null,
    });

    const split = await splitFileForUpload(file);

    if (!split.split && file.size <= DIRECT_FILE_MAX_BYTES) {
      updateUploadItem(item.id, {
        type,
        stage: "uploading",
        totalParts: 1,
        partsCompleted: 0,
      });

      const formData = new FormData();
      formData.append("type", type);
      formData.append("file", file);

      const source = await sendSourceForm(formData);
      upsertSource(source);
      onQuotaRefresh?.();
      updateUploadItem(item.id, {
        type,
        stage: "done",
        totalParts: 1,
        partsCompleted: 1,
      });
      return;
    }

    const totalParts = split.parts.length;
    updateUploadItem(item.id, {
      type,
      totalParts,
      partsCompleted: 0,
      stage: "uploading",
    });

    const parent = await sendSourceJson({
      action: "init",
      type,
      fileName: file.name,
      fileSize: file.size,
      totalParts,
      ...(split.totalPages > 0 ? { totalPages: split.totalPages } : {}),
    });
    upsertSource(parent);

    try {
      for (let index = 0; index < split.parts.length; index += 1) {
        const part = split.parts[index];
        if (!part) {
          throw new Error("The file split produced an empty part.");
        }

        updateUploadItem(item.id, {
          stage: "uploading",
          totalParts,
          partsCompleted: index,
        });

        const formData = new FormData();
        formData.append("parentSourceId", parent.id);
        formData.append("partIndex", String(index + 1));
        formData.append("pageOffset", String(part.pageOffset));
        formData.append(
          "file",
          new Blob([bytesToArrayBuffer(part.bytes)], {
            type: FILE_MIME_TYPES[type],
          }),
          // Keep the original file name so DOCX citation URLs and source names
          // match the document the teacher uploaded, not a temporary part.
          file.name,
        );

        const source = await sendSourceForm(formData);
        upsertSource(source);
        updateUploadItem(item.id, { partsCompleted: index + 1 });
      }

      updateUploadItem(item.id, { stage: "finalizing" });
      const completed = await sendSourceJson({
        action: "finalize",
        parentSourceId: parent.id,
        status: "ready",
      });
      upsertSource(completed);
      onQuotaRefresh?.();
      updateUploadItem(item.id, {
        stage: "done",
        partsCompleted: totalParts,
      });
    } catch (error) {
      const message = queueErrorMessage(error);

      try {
        await sendSourceJson({
          action: "finalize",
          parentSourceId: parent.id,
          status: "failed",
          error: message,
        });
      } catch (finalizeError) {
        if (
          finalizeError instanceof ApiClientError &&
          isSourceBody(finalizeError.body)
        ) {
          upsertSource(finalizeError.body.source);
        }
      }

      throw error;
    }
  };

  const handleFileSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setActionError(null);

    if (sourceGate.blocked) {
      setActionError(sourceGate.message ?? "Adding sources is unavailable.");
      return;
    }

    if (selectedFiles.length === 0) {
      setActionError("Choose at least one PDF, DOCX, or PPTX file.");
      return;
    }

    const files = [...selectedFiles];
    const queue: UploadQueueItem[] = files.map((file, index) => ({
      id: `${Date.now()}-${index}-${Math.random().toString(36).slice(2)}`,
      fileName: file.name,
      fileSize: file.size,
      type: fileSourceType(file),
      fileIndex: index + 1,
      fileCount: files.length,
      stage: "waiting",
      totalParts: null,
      partsCompleted: 0,
      startedAt: null,
      error: null,
    }));

    setUploadQueue(queue);
    setSelectedFiles([]);
    setFileInputKey((key) => key + 1);
    setQueueRunning(true);

    try {
      for (let index = 0; index < files.length; index += 1) {
        const file = files[index];
        const item = queue[index];
        if (!file || !item) continue;

        try {
          await uploadQueueFile(file, item);
        } catch (error) {
          const message = queueErrorMessage(error);
          updateUploadItem(item.id, { stage: "failed", error: message });

          if (error instanceof ApiClientError && isSourceBody(error.body)) {
            upsertSource(error.body.source);
          }
        }
      }
    } finally {
      setQueueRunning(false);
      setReloadKey((key) => key + 1);
    }
  };

  const handleYouTubeSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setActionError(null);

    if (sourceGate.blocked) {
      setActionError(sourceGate.message ?? "Adding sources is unavailable.");
      return;
    }

    if (!youTubeUrl.trim()) {
      setActionError("Enter a YouTube lecture URL first.");
      return;
    }

    const formData = new FormData();
    formData.append("type", "youtube");
    formData.append("url", youTubeUrl.trim());

    const source = await submitSource(formData, "youtube");
    if (source) {
      setYouTubeUrl("");
    }
  };

  const handleArticleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setActionError(null);

    if (sourceGate.blocked) {
      setActionError(sourceGate.message ?? "Adding sources is unavailable.");
      return;
    }

    if (!articleUrl.trim()) {
      setActionError("Enter an article URL first.");
      return;
    }

    const formData = new FormData();
    formData.append("type", "article");
    formData.append("url", articleUrl.trim());

    const source = await submitSource(formData, "article");
    if (source) {
      setArticleUrl("");
    }
  };

  const handleRemoveSource = async (source: SourceSummary) => {
    const chunkLabel = `${source.chunkCount} embedded ${
      source.chunkCount === 1 ? "chunk" : "chunks"
    }`;

    if (
      !window.confirm(
        `Remove "${source.name}" and its ${chunkLabel}? This cannot be undone.`,
      )
    ) {
      return;
    }

    const pendingName = `delete-${source.id}`;
    setPendingAction(pendingName);
    setActionError(null);

    try {
      await apiFetch(
        `/api/projects/${projectId}/sources?sourceId=${encodeURIComponent(source.id)}`,
        { method: "DELETE" },
      );
      setSources((current) => current.filter((item) => item.id !== source.id));
    } catch (error) {
      failAction(error);
    } finally {
      setPendingAction(null);
    }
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

  const clearFinishedUploads = () => {
    setUploadQueue((current) =>
      current.filter((item) => isActiveUploadStage(item.stage)),
    );
  };

  const busy = pendingAction !== null || queueRunning;

  if (authLoading || (loading && !project)) {
    return (
      <div className="flex flex-col h-full">
        <div className="px-4 py-3 border-b border-slate-200">
          <h3 className="font-semibold text-slate-900 text-lg">Sources</h3>
        </div>
        <div className="flex-1 flex items-center justify-center">
          <LoadingState label="Loading project…" />
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full bg-white">
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-200">
        <h3 className="font-semibold text-slate-900 text-lg flex items-center gap-2">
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
            onClick={() => setReloadKey((key) => key + 1)}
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
          {sourceGate.blocked ? (
            <div className="space-y-2">
              <button
                type="button"
                disabled
                className="flex w-full cursor-not-allowed items-center justify-center gap-2 rounded-lg border border-slate-200 bg-slate-100 px-3 py-3 text-sm font-medium text-slate-400"
              >
                {addSourceButtonLabel}
              </button>
              <QuotaGateNotice gate={sourceGate} />
            </div>
          ) : addSourceOpen ? (
            <>
              <div className="mb-2 flex items-center justify-between gap-2">
                <h4 className="text-sm font-semibold text-slate-900">
                  Add a source
                </h4>
                <button
                  type="button"
                  onClick={() => setAddSourceOpen(false)}
                  className="text-xs font-medium text-slate-500 transition-colors hover:text-slate-900"
                >
                  Close
                </button>
              </div>

              <div className="overflow-hidden rounded-lg border border-slate-300">
                <div
                  role="tablist"
                  aria-label="Source type"
                  className="grid grid-cols-3 gap-px bg-slate-200"
                >
                  {(
                    [
                      { id: "file", label: "Document" },
                      { id: "youtube", label: "YouTube" },
                      { id: "article", label: "Article" },
                    ] as const
                  ).map((method) => (
                    <button
                      key={method.id}
                      type="button"
                      role="tab"
                      aria-selected={addMethod === method.id}
                      onClick={() => setAddMethod(method.id)}
                      className={`px-2 py-2 text-xs font-medium transition-colors ${
                        addMethod === method.id
                          ? "bg-white text-slate-900"
                          : "bg-slate-50 text-slate-600 hover:bg-white hover:text-slate-900"
                      }`}
                    >
                      {method.label}
                    </button>
                  ))}
                </div>

                <div className="p-3">
                  <form
                    onSubmit={handleFileSubmit}
                    hidden={addMethod !== "file"}
                    className="space-y-2"
                  >
                    <label
                      htmlFor="document-files"
                      className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-md border border-dashed border-slate-300 bg-slate-50 px-3 py-4 text-center transition-colors hover:border-blue-400 hover:bg-blue-50"
                    >
                      <span className="text-sm font-medium text-slate-800">
                        Choose documents
                      </span>
                      <span className="text-xs text-slate-500">
                        PDF, DOCX, or PPTX · up to{" "}
                        {Math.round(SOURCE_MAX_FILE_BYTES / (1024 * 1024))} MB per
                        file
                      </span>
                    </label>
                    <input
                      key={fileInputKey}
                      id="document-files"
                      type="file"
                      multiple
                      accept=".pdf,.docx,.pptx"
                      onChange={(event) => {
                        setSelectedFiles(Array.from(event.target.files ?? []));
                        setActionError(null);
                      }}
                      disabled={busy}
                      className="sr-only"
                    />
                    <p className="text-xs text-slate-500">
                      Large files are split automatically; pages, slides, and
                      headings stay available for citations.
                    </p>
                    {selectedFiles.length > 0 ? (
                      <p
                        className="break-all text-xs text-slate-600"
                        aria-live="polite"
                      >
                        {selectedFiles.length === 1
                          ? selectedFiles[0]?.name
                          : `${selectedFiles.length} files selected: ${selectedFiles
                              .map((file) => file.name)
                              .join(", ")}`}
                      </p>
                    ) : null}
                    <button
                      type="submit"
                      disabled={busy || selectedFiles.length === 0}
                      className="inline-flex items-center justify-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-400"
                    >
                      {queueRunning ? (
                        <>
                          <Spinner className="h-3.5 w-3.5" />
                          Uploading…
                        </>
                      ) : selectedFiles.length > 1 ? (
                        `Upload ${selectedFiles.length} Documents`
                      ) : (
                        "Upload Document"
                      )}
                    </button>
                  </form>

                  <form
                    onSubmit={handleYouTubeSubmit}
                    hidden={addMethod !== "youtube"}
                    className="space-y-2"
                  >
                    <label htmlFor="youtube-url" className="block text-sm font-medium text-slate-700">
                      YouTube lecture URL
                    </label>
                    <input
                      id="youtube-url"
                      type="url"
                      value={youTubeUrl}
                      onChange={(event) => {
                        setYouTubeUrl(event.target.value);
                        setActionError(null);
                      }}
                      placeholder="https://www.youtube.com/watch?v=..."
                      disabled={busy}
                      className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-50"
                    />
                    <p className="text-xs text-slate-500">
                      Captions are required. Videos without a transcript fail with a
                      clear reason.
                    </p>
                    <button
                      type="submit"
                      disabled={busy || !youTubeUrl.trim()}
                      className="inline-flex items-center justify-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-400"
                    >
                      {pendingAction === "youtube" ? (
                        <>
                          <Spinner className="h-3.5 w-3.5" />
                          Fetching transcript…
                        </>
                      ) : (
                        "Add YouTube Video"
                      )}
                    </button>
                  </form>

                  <form
                    onSubmit={handleArticleSubmit}
                    hidden={addMethod !== "article"}
                    className="space-y-2"
                  >
                    <label htmlFor="article-url" className="block text-sm font-medium text-slate-700">
                      Article URL
                    </label>
                    <input
                      id="article-url"
                      type="url"
                      value={articleUrl}
                      onChange={(event) => {
                        setArticleUrl(event.target.value);
                        setActionError(null);
                      }}
                      placeholder="https://example.com/article"
                      disabled={busy}
                      className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-50"
                    />
                    <p className="text-xs text-slate-500">
                      The readable body is extracted and kept with its title and URL
                      for citations.
                    </p>
                    <button
                      type="submit"
                      disabled={busy || !articleUrl.trim()}
                      className="inline-flex items-center justify-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-400"
                    >
                      {pendingAction === "article" ? (
                        <>
                          <Spinner className="h-3.5 w-3.5" />
                          Extracting article…
                        </>
                      ) : (
                        "Add Article"
                      )}
                    </button>
                  </form>
                </div>
          </div>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setAddSourceOpen(true)}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 px-3 py-3 text-sm font-medium text-slate-600 transition-colors hover:border-blue-400 hover:bg-blue-50 hover:text-slate-900"
            >
              <svg
                className="h-4 w-4"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M12 4v16m8-8H4"
                />
              </svg>
              {addSourceIdleLabel}
            </button>
          )}

          {uploadQueue.length > 0 ? (
            <section aria-label="Upload queue" className="mt-3">
              <div className="mb-2 flex items-center justify-between gap-3">
                <h4 className="text-sm font-semibold text-slate-900">
                  Upload queue
                </h4>
                {!queueRunning ? (
                  <button
                    type="button"
                    onClick={clearFinishedUploads}
                    className="text-xs font-medium text-slate-600 underline underline-offset-4 hover:text-slate-900"
                  >
                    Clear finished
                  </button>
                ) : null}
              </div>
              <ul className="space-y-2">
                {uploadQueue.map((item) => {
                  const active = isActiveUploadStage(item.stage);
                  const percent =
                    item.totalParts && item.totalParts > 0
                      ? Math.round(
                          (item.partsCompleted / item.totalParts) * 100,
                        )
                      : item.stage === "done"
                        ? 100
                        : 0;

                  return (
                    <li
                      key={item.id}
                      className="rounded-lg border border-slate-300 px-3 py-2"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-slate-900">
                            {item.fileName}
                          </p>
                          <p
                            className={`mt-0.5 text-xs ${
                              item.stage === "failed"
                                ? "text-red-700"
                                : "text-slate-500"
                            }`}
                            aria-live="polite"
                          >
                            {active ? (
                              <Spinner className="mr-1.5 inline h-3 w-3 align-[-2px]" />
                            ) : null}
                            {uploadStatusText(item, now)}
                          </p>
                          {item.error ? (
                            <p className="mt-1 rounded-md bg-red-50 px-2 py-1 text-xs text-red-800">
                              {item.error}
                            </p>
                          ) : null}
                          {item.totalParts && item.totalParts > 1 ? (
                            <div className="mt-2 max-w-sm space-y-1">
                              <div
                                role="progressbar"
                                aria-label={`${item.fileName} parts uploaded`}
                                aria-valuemin={0}
                                aria-valuemax={item.totalParts}
                                aria-valuenow={Math.min(
                                  item.partsCompleted,
                                  item.totalParts,
                                )}
                                className="h-1.5 overflow-hidden rounded-full bg-slate-200"
                              >
                                <div
                                  className="h-full bg-blue-700"
                                  style={{ width: `${percent}%` }}
                                />
                              </div>
                              <p className="text-xs text-slate-500">
                                {Math.min(
                                  item.partsCompleted,
                                  item.totalParts,
                                )}{" "}
                                of {item.totalParts} parts uploaded
                              </p>
                            </div>
                          ) : null}
                        </div>
                        <span className="shrink-0 text-xs text-slate-500">
                          {formatFileSize(item.fileSize)}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
        </section>

        <section>
          <div className="mb-2 flex items-baseline justify-between gap-4">
            <h4 className="text-sm font-semibold text-slate-900">Your sources</h4>
            {progressWarning ? (
              <span className="text-xs font-medium text-amber-700">{progressWarning}</span>
            ) : null}
          </div>

          {!loading && sources.length === 0 ? (
            <div className="rounded-md border border-dashed border-slate-300 px-4 py-6 text-sm text-slate-500 text-center">
              No sources added yet. Upload a document or add a YouTube or article link above.
            </div>
          ) : (
            <ul className="divide-y divide-slate-200 rounded-lg border border-slate-300">
              {sources.map((source) => {
                const deleting = pendingAction === `delete-${source.id}`;
                const retrying = pendingAction === `retry-${source.id}`;
                const canRetry =
                  !!source.url &&
                  (source.type === "youtube" || source.type === "article");
                const embeddingProgress = embeddingPercent(source);
                const remainingSeconds =
                  source.status === "processing"
                    ? estimateRemainingSeconds(source, now)
                    : null;
                const providerLabel = embeddingProviderLabel(source.embeddingProvider);
                const partsLabel = sourcePartsLabel(source);

                return (
                  <li key={source.id} className="px-4 py-3">
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <SourceStatusBadge
                            status={source.status}
                            onReprocess={
                              canRetry &&
                              !sourceGate.blocked &&
                              (source.status === "failed" || source.status === "queued")
                                ? () => void handleReprocess(source)
                                : undefined
                            }
                          />
                          <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                            {SOURCE_TYPE_LABELS[source.type]}
                          </span>
                        </div>

                        <p
                          className="mt-1 line-clamp-2 font-medium text-slate-900"
                          title={source.name}
                        >
                          {source.name}
                        </p>

                        <p className="mt-0.5 text-xs text-slate-500">
                          {source.status === "ready"
                            ? `${source.chunkCount} ${source.chunkCount === 1 ? "chunk" : "chunks"} embedded${
                                providerLabel ? ` · via ${providerLabel}` : ""
                              }${partsLabel ? ` · ${partsLabel}` : ""}`
                            : source.status === "processing"
                            ? processingStageLabel(source)
                            : source.status === "queued"
                            ? "Waiting to be processed"
                            : `Processing failed${partsLabel ? ` · ${partsLabel}` : ""}`}
                        </p>

                        {source.status === "processing" &&
                        (source.stage === "embedding" ||
                          source.stage === "saving") &&
                        source.totalChunks > 0 ? (
                          <div className="mt-2 max-w-sm space-y-1">
                            <div
                              role="progressbar"
                              aria-label={
                                source.stage === "saving"
                                  ? "Chunks stored"
                                  : "Chunks embedded"
                              }
                              aria-valuemin={0}
                              aria-valuemax={source.totalChunks}
                              aria-valuenow={Math.min(
                                source.chunksCompleted,
                                source.totalChunks,
                              )}
                              className="h-1.5 overflow-hidden rounded-full bg-slate-200"
                            >
                              <div
                                className="h-full bg-blue-700"
                                style={{ width: `${embeddingProgress ?? 0}%` }}
                              />
                            </div>
                            <p className="text-xs text-slate-500">
                              {source.stage === "embedding"
                                ? remainingSeconds !== null
                                  ? formatRemainingSeconds(remainingSeconds)
                                  : "Estimating remaining time…"
                                : "Writing chunks to Firestore…"}
                              {embeddingProgress !== null
                                ? ` · ${embeddingProgress}% of chunks ${
                                    source.stage === "saving"
                                      ? "stored"
                                      : "embedded"
                                  }`
                                : ""}
                            </p>
                          </div>
                        ) : null}

                        {source.error ? (
                          <p className="mt-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
                            {source.error}
                          </p>
                        ) : null}

                        {retrying ? (
                          <p className="mt-2 inline-flex items-center gap-2 text-sm text-slate-600" aria-live="polite">
                            <Spinner className="h-3.5 w-3.5" />
                            Reprocessing this source…
                          </p>
                        ) : null}
                      </div>

                      <button
                        type="button"
                        onClick={() => void handleRemoveSource(source)}
                        disabled={busy}
                        title={`Remove ${source.name}`}
                        className="shrink-0 text-xs font-medium text-slate-500 transition-colors hover:text-red-700 disabled:cursor-not-allowed disabled:text-slate-300"
                      >
                        {deleting ? (
                          <>
                            <Spinner className="mr-1 inline h-3 w-3" />
                            Removing…
                          </>
                        ) : (
                          "Remove"
                        )}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
