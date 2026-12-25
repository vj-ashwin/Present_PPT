"use client";

import { useState, type FormEvent } from "react";
import { Spinner } from "@/components/ui/spinner";
import {
  quotaActionButtonLabel,
  type quotaActionGate,
  type QuotaSnapshot,
} from "@/lib/limits/quota-display";
import type { SourceSummary } from "@/lib/projects/types";
import { SOURCE_MAX_FILE_BYTES } from "@/lib/sources/upload-limits";
import { QuotaGateNotice } from "./quota-gate-notice";

interface AddSourcePanelProps {
  sourceCount: number;
  quota?: QuotaSnapshot | null;
  sourceGate: ReturnType<typeof quotaActionGate>;
  busy: boolean;
  queueRunning: boolean;
  pendingAction: string | null;
  onError: (message: string | null) => void;
  onUploadFiles: (files: File[]) => Promise<void>;
  onSubmitSource: (
    formData: FormData,
    pendingName: string,
  ) => Promise<SourceSummary | null>;
}

/** The document, YouTube, and article forms. */
export function AddSourcePanel({
  sourceCount,
  quota,
  sourceGate,
  busy,
  queueRunning,
  pendingAction,
  onError,
  onUploadFiles,
  onSubmitSource,
}: AddSourcePanelProps) {
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [youTubeUrl, setYouTubeUrl] = useState("");
  const [articleUrl, setArticleUrl] = useState("");
  const [addMethod, setAddMethod] = useState<"file" | "youtube" | "article">(
    "file",
  );
  // Keep the add form out of the way once a project has sources; it is a
  // secondary action, not the main content of the pane.
  const [addSourceOpen, setAddSourceOpen] = useState(false);

  const addSourceIdleLabel =
    sourceCount === 0 ? "Add your first source" : "Add another source";
  const addSourceButtonLabel = quotaActionButtonLabel(
    quota,
    "source",
    addSourceIdleLabel,
  );

  const handleFileSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onError(null);

    if (sourceGate.blocked) {
      onError(sourceGate.message ?? "Adding sources is unavailable.");
      return;
    }

    if (selectedFiles.length === 0) {
      onError("Choose at least one PDF, DOCX, or PPTX file.");
      return;
    }

    const files = [...selectedFiles];
    setSelectedFiles([]);
    setFileInputKey((key) => key + 1);
    await onUploadFiles(files);
  };

  const handleYouTubeSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onError(null);

    if (sourceGate.blocked) {
      onError(sourceGate.message ?? "Adding sources is unavailable.");
      return;
    }

    if (!youTubeUrl.trim()) {
      onError("Enter a YouTube lecture URL first.");
      return;
    }

    const formData = new FormData();
    formData.append("type", "youtube");
    formData.append("url", youTubeUrl.trim());

    const source = await onSubmitSource(formData, "youtube");
    if (source) {
      setYouTubeUrl("");
    }
  };

  const handleArticleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onError(null);

    if (sourceGate.blocked) {
      onError(sourceGate.message ?? "Adding sources is unavailable.");
      return;
    }

    if (!articleUrl.trim()) {
      onError("Enter an article URL first.");
      return;
    }

    const formData = new FormData();
    formData.append("type", "article");
    formData.append("url", articleUrl.trim());

    const source = await onSubmitSource(formData, "article");
    if (source) {
      setArticleUrl("");
    }
  };

  return sourceGate.blocked ? (
    <div className="space-y-2">
      <button
        type="button"
        disabled
        className="flex w-full cursor-not-allowed items-center justify-center gap-2 rounded-lg border border-slate-200 bg-slate-100 px-3 py-3 text-sm font-medium text-slate-600"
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
                onError(null);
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
              className="inline-flex items-center justify-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600"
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
                onError(null);
              }}
              placeholder="https://www.youtube.com/watch?v=..."
              disabled={busy}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-50"
            />
            <p className="text-xs text-slate-500">
              Captions are required. Videos without a transcript fail with a
              clear reason.
            </p>
            <button
              type="submit"
              disabled={busy || !youTubeUrl.trim()}
              className="inline-flex items-center justify-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600"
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
                onError(null);
              }}
              placeholder="https://example.com/article"
              disabled={busy}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-50"
            />
            <p className="text-xs text-slate-500">
              The readable body is extracted and kept with its title and URL
              for citations.
            </p>
            <button
              type="submit"
              disabled={busy || !articleUrl.trim()}
              className="inline-flex items-center justify-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600"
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
  );
}
