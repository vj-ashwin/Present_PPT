"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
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

export function ProjectSources({ projectId }: { projectId: string }) {
  const router = useRouter();
  const { user, loading: authLoading } = useRequireAuth();

  const [project, setProject] = useState<ProjectSummary | null>(null);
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

  const hasProcessing = sources.some(
    (source) => source.status === "processing",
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
          setProgressWarning(null);
        }
      } catch (error) {
        if (cancelled) return;

        if (error instanceof ApiClientError && error.status === 401) {
          cancelled = true;
          router.replace("/signin");
          return;
        }

        setProgressWarning(
          "Live progress is temporarily unavailable. Retrying…",
        );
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
  }, [authLoading, projectId, router, shouldPoll, user]);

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

        setProject(projectBody.project);
        setSources(sourcesBody.sources ?? []);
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
  }, [authLoading, projectId, reloadKey, router, user]);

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
      <main className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-4xl items-center justify-center px-6">
        <LoadingState label="Loading project…" />
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-4xl px-6 py-12">
      <div className="flex items-start justify-between gap-6">
        <div>
          <p className="text-sm font-medium uppercase tracking-[0.2em] text-slate-500">
            Project sources
          </p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight text-slate-900">
            {project?.title ?? "Project"}
          </h1>
          <p className="mt-2 text-slate-600">
            {project?.subject
              ? `${project.subject} · ${project.durationMinutes} minutes`
              : "Upload the material this lecture deck should be built from."}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <Link
            href={`/projects/${projectId}/intake`}
            className="rounded-md bg-blue-700 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800"
          >
            Structured Intake
          </Link>
          <Link
            href="/projects"
            className="shrink-0 rounded-md border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100"
          >
            All projects
          </Link>
        </div>
      </div>

      {pageError ? (
        <div
          role="alert"
          className="mt-6 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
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
        <p
          role="alert"
          className="mt-6 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          {actionError}
        </p>
      ) : null}

      <section className="mt-8">
        <h2 className="text-xl font-semibold text-slate-900">Add source</h2>
        <p className="mt-2 text-sm text-slate-600">
          Files are parsed on the server, split into citation-preserving chunks,
          embedded in batches, and stored under your project. Large documents show
          live chunk progress and an estimate of the remaining time.
        </p>

        <div className="mt-5 space-y-5">
          <form
            onSubmit={handleFileSubmit}
            className="rounded-lg border border-slate-300 p-5"
          >
            <div>
              <label
                htmlFor="document-file"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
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
                Maximum 10 MB. File contents are processed in memory and are not
                stored as public files.
              </p>
            </div>
            <button
              type="submit"
              disabled={busy || !file}
              className="mt-4 inline-flex items-center justify-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-400"
            >
              {pendingAction === "file" ? (
                <>
                  <Spinner />
                  Uploading…
                </>
              ) : (
                "Upload Document"
              )}
            </button>
          </form>

          <form
            onSubmit={handleYouTubeSubmit}
            className="rounded-lg border border-slate-300 p-5"
          >
            <label
              htmlFor="youtube-url"
              className="block text-sm font-medium text-slate-700 mb-1"
            >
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
              Captions are required. If a video has no transcript, the source is
              marked failed with a clear reason.
            </p>
            <button
              type="submit"
              disabled={busy || !youTubeUrl.trim()}
              className="mt-4 inline-flex items-center justify-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-400"
            >
              {pendingAction === "youtube" ? (
                <>
                  <Spinner />
                  Fetching transcript…
                </>
              ) : (
                "Add YouTube Video"
              )}
            </button>
          </form>

          <form
            onSubmit={handleArticleSubmit}
            className="rounded-lg border border-slate-300 p-5"
          >
            <label
              htmlFor="article-url"
              className="block text-sm font-medium text-slate-700 mb-1"
            >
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
              The server extracts the readable article body with Readability and
              keeps the title and URL for citations.
            </p>
            <button
              type="submit"
              disabled={busy || !articleUrl.trim()}
              className="mt-4 inline-flex items-center justify-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-400"
            >
              {pendingAction === "article" ? (
                <>
                  <Spinner />
                  Extracting article…
                </>
              ) : (
                "Add Article"
              )}
            </button>
          </form>
        </div>
      </section>

      <section className="mt-10">
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="text-xl font-semibold text-slate-900">Your sources</h2>
          <span className="text-sm text-slate-500">
            {sources.length} {sources.length === 1 ? "source" : "sources"}
          </span>
        </div>

        {progressWarning ? (
          <p
            role="status"
            className="mt-3 text-xs font-medium text-amber-700"
          >
            {progressWarning}
          </p>
        ) : null}

        {!loading && sources.length === 0 ? (
          <p className="mt-4 rounded-md border border-dashed border-slate-300 px-4 py-6 text-sm text-slate-500">
            No sources added yet. Upload a document or add a YouTube or article
            link above.
          </p>
        ) : null}

        <ul className="mt-4 divide-y divide-slate-200 rounded-lg border border-slate-300">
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
            const providerLabel = embeddingProviderLabel(
              source.embeddingProvider,
            );

            return (
              <li key={source.id} className="px-4 py-4">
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
                      <span className="truncate font-medium text-slate-900">
                        {source.name}
                      </span>
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                        {SOURCE_TYPE_LABELS[source.type]}
                      </span>
                    </div>

                    <p className="mt-2 text-xs text-slate-500">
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
                      <div className="mt-2 max-w-sm space-y-1.5">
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
                      <p
                        className="mt-2 inline-flex items-center gap-2 text-sm text-slate-600"
                        aria-live="polite"
                      >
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
      </section>
    </main>
  );
}
