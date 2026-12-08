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
} from "@/lib/projects/progress";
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

function fileSourceType(file: File) {
  const extension = file.name.toLowerCase().split(".").pop() ?? "";
  return FILE_TYPES[extension] ?? null;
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
}

export function SourcesPane({ projectId, project, onSourcesChange }: SourcesPaneProps) {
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

  const [file, setFile] = useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [youTubeUrl, setYouTubeUrl] = useState("");
  const [articleUrl, setArticleUrl] = useState("");

  const hasProcessing = sources.some((source) => source.status === "processing");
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
    if (!hasProcessing) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [hasProcessing]);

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

        if (project) {
          // Already loaded from parent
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

  const failAction = (error: unknown) => {
    if (error instanceof ApiClientError) {
      if (isSourceBody(error.body)) {
        upsertSource(error.body.source);
      }
      if (error.status === 401) {
        router.replace("/signin");
      }
    }

    setActionError(
      error instanceof Error ? error.message : "The source could not be added.",
    );
  };

  const submitSource = async (formData: FormData, pendingName: string) => {
    setPendingAction(pendingName);
    setActionError(null);

    try {
      const response = await apiFetch(`/api/projects/${projectId}/sources`, {
        method: "POST",
        body: formData,
      });
      const body = (await response.json()) as { source?: SourceSummary };

      if (!body.source) {
        throw new Error("The server did not return the processed source.");
      }

      upsertSource(body.source);
      return body.source;
    } catch (error) {
      failAction(error);
      return null;
    } finally {
      setPendingAction(null);
    }
  };

  const handleFileSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setActionError(null);

    if (!file) {
      setActionError("Choose a PDF, DOCX, or PPTX file first.");
      return;
    }

    const sourceType = fileSourceType(file);
    if (!sourceType) {
      setActionError("Only PDF, DOCX, and PPTX files are supported.");
      return;
    }

    const formData = new FormData();
    formData.append("type", sourceType);
    formData.append("file", file);

    const source = await submitSource(formData, "file");
    if (source) {
      setFile(null);
      setFileInputKey((key) => key + 1);
    }
  };

  const handleYouTubeSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setActionError(null);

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

  const busy = pendingAction !== null;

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
      <div className="px-4 py-3 border-b border-slate-200">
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
        <section>
          <p className="text-sm text-slate-600 mb-3">
            Files are parsed on the server, split into citation-preserving chunks,
            embedded in batches, and stored under your project. Large documents show
            live chunk progress and an estimate of the remaining time.
          </p>

          <div className="space-y-3">
            <form onSubmit={handleFileSubmit} className="rounded-lg border border-slate-300 p-4">
              <label htmlFor="document-file" className="block text-sm font-medium text-slate-700 mb-1">
                Upload Document (PDF / DOCX / PPTX)
              </label>
              <input
                key={fileInputKey}
                id="document-file"
                type="file"
                accept=".pdf,.docx,.pptx"
                onChange={(event) => {
                  setFile(event.target.files?.[0] ?? null);
                  setActionError(null);
                }}
                disabled={busy}
                className="block w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 file:mr-3 file:rounded file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-slate-700 disabled:bg-slate-50"
              />
              <p className="mt-2 text-xs text-slate-500">
                Maximum 10 MB. File contents are processed in memory and are not stored as public files.
              </p>
              <button
                type="submit"
                disabled={busy || !file}
                className="mt-3 inline-flex items-center justify-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-400"
              >
                {pendingAction === "file" ? (
                  <>
                    <Spinner className="h-3.5 w-3.5" />
                    Uploading…
                  </>
                ) : (
                  "Upload Document"
                )}
              </button>
            </form>

            <form onSubmit={handleYouTubeSubmit} className="rounded-lg border border-slate-300 p-4">
              <label htmlFor="youtube-url" className="block text-sm font-medium text-slate-700 mb-1">
                YouTube Lecture URL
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
              <p className="mt-2 text-xs text-slate-500">
                Captions are required. If a video has no transcript, the source is marked failed with a clear reason.
              </p>
              <button
                type="submit"
                disabled={busy || !youTubeUrl.trim()}
                className="mt-3 inline-flex items-center justify-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-400"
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

            <form onSubmit={handleArticleSubmit} className="rounded-lg border border-slate-300 p-4">
              <label htmlFor="article-url" className="block text-sm font-medium text-slate-700 mb-1">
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
              <p className="mt-2 text-xs text-slate-500">
                The server extracts the readable article body with Readability and keeps the title and URL for citations.
              </p>
              <button
                type="submit"
                disabled={busy || !articleUrl.trim()}
                className="mt-3 inline-flex items-center justify-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-400"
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
        </section>

        <section>
          <div className="flex items-baseline justify-between gap-4 mb-3">
            <h4 className="text-lg font-semibold text-slate-900">Your sources</h4>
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

                return (
                  <li key={source.id} className="px-4 py-3">
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <SourceStatusBadge
                            status={source.status}
                            onReprocess={
                              canRetry && (source.status === "failed" || source.status === "queued")
                                ? () => void handleReprocess(source)
                                : undefined
                            }
                          />
                          <span className="truncate font-medium text-slate-900">{source.name}</span>
                          <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                            {SOURCE_TYPE_LABELS[source.type]}
                          </span>
                        </div>

                        <p className="mt-1 text-xs text-slate-500">
                          {source.status === "ready"
                            ? `${source.chunkCount} ${source.chunkCount === 1 ? "chunk" : "chunks"} embedded${
                                providerLabel ? ` · via ${providerLabel}` : ""
                              }`
                            : source.status === "processing"
                            ? processingStageLabel(source)
                            : source.status === "queued"
                            ? "Waiting to be processed"
                            : "Processing failed"}
                          {source.fileName ? ` · ${source.fileName}` : ""}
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
                        className="inline-flex shrink-0 items-center gap-2 text-sm font-medium text-red-700 underline underline-offset-4 hover:text-red-800 disabled:cursor-not-allowed disabled:text-slate-400"
                      >
                        {deleting ? (
                          <>
                            <Spinner className="h-3.5 w-3.5" />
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