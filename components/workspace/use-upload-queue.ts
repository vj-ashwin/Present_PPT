"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ApiClientError } from "@/lib/api/client";
import type { SourceSummary } from "@/lib/projects/types";
import { splitFileForUpload } from "@/lib/sources/client-file-splitter";
import { hashFile } from "@/lib/sources/file-hash";
import {
  DIRECT_FILE_MAX_BYTES,
  SOURCE_MAX_FILE_BYTES,
} from "@/lib/sources/upload-limits";
import {
  FILE_MIME_TYPES,
  bytesToArrayBuffer,
  fileSourceType,
  isActiveUploadStage,
  isSourceBody,
  type UploadQueueItem,
} from "./source-upload";

interface UploadQueueOptions {
  sendSourceForm: (formData: FormData) => Promise<SourceSummary>;
  sendSourceJson: (payload: Record<string, unknown>) => Promise<SourceSummary>;
  upsertSource: (source: SourceSummary) => void;
  onQuotaRefresh?: () => void;
  onFinished: () => void;
}

/** Uploads documents one after another, splitting large ones into parts. */
export function useUploadQueue({
  sendSourceForm,
  sendSourceJson,
  upsertSource,
  onQuotaRefresh,
  onFinished,
}: UploadQueueOptions) {
  const router = useRouter();
  const [uploadQueue, setUploadQueue] = useState<UploadQueueItem[]>([]);
  const [queueRunning, setQueueRunning] = useState(false);

  const updateUploadItem = (id: string, patch: Partial<UploadQueueItem>) => {
    setUploadQueue((current) =>
      current.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    );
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

    const fileHash = await hashFile(file);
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
      if (fileHash) formData.append("fileHash", fileHash);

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
      ...(fileHash ? { fileHash } : {}),
    });
    upsertSource(parent);
    // An unfinished upload of this same file comes back with its saved parts.
    const firstPart = Math.min(parent.partsCompleted, totalParts);

    try {
      for (let index = firstPart; index < split.parts.length; index += 1) {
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

  const runUploadQueue = async (files: File[]) => {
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
      onFinished();
    }
  };

  const clearFinishedUploads = () => {
    setUploadQueue((current) =>
      current.filter((item) => isActiveUploadStage(item.stage)),
    );
  };

  return {
    uploadQueue,
    queueRunning,
    hasActiveUpload: uploadQueue.some((item) => isActiveUploadStage(item.stage)),
    runUploadQueue,
    clearFinishedUploads,
  };
}
