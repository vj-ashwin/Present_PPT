import { Spinner } from "@/components/ui/spinner";
import {
  formatFileSize,
  isActiveUploadStage,
  uploadStatusText,
  type UploadQueueItem,
} from "./source-upload";

interface UploadQueueListProps {
  items: UploadQueueItem[];
  now: number;
  running: boolean;
  onClearFinished: () => void;
}

export function UploadQueueList({
  items,
  now,
  running,
  onClearFinished,
}: UploadQueueListProps) {
  if (items.length === 0) return null;

  return (
    <section aria-label="Upload queue" className="mt-3">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h4 className="text-sm font-semibold text-slate-900">
          Upload queue
        </h4>
        {!running ? (
          <button
            type="button"
            onClick={onClearFinished}
            className="text-xs font-medium text-slate-600 underline underline-offset-4 hover:text-slate-900"
          >
            Clear finished
          </button>
        ) : null}
      </div>
      <ul className="space-y-2">
        {items.map((item) => {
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
  );
}
