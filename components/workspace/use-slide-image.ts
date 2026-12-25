"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch, ApiClientError } from "@/lib/api/client";
import {
  ImagePrepareError,
  prepareImageForUpload,
} from "@/lib/images/client-image";
import type { Slide } from "@/lib/validation/slide-schema";
import type { PendingSlideImage } from "./slide-preview";

export type SlideImagePatch = Pick<
  Slide,
  "storedImage" | "image" | "visualPreference" | "visual"
>;

export interface SlideImageError {
  message: string;
  retry: (() => void) | null;
}

export interface SlideImageController {
  slideId: string | null;
  pending: PendingSlideImage | null;
  busy: boolean;
  error: SlideImageError | null;
  upload: (file: File, source: "upload" | "paste") => Promise<void>;
  importExternal: (input: {
    url: string;
    attribution?: string;
    alt?: string;
  }) => Promise<boolean>;
  remove: () => Promise<boolean>;
  clearError: () => void;
}

export type RunDeckChange = <T extends { revision?: number }>(
  request: () => Promise<Response>,
) => Promise<T>;

interface ExternalInput {
  url: string;
  attribution?: string;
  alt?: string;
}

export interface SlideImageBody {
  slide?: Slide;
  revision?: number;
}

interface Scoped<T> {
  slideId: string | null;
  value: T;
}

function messageFor(error: unknown, fallback: string): string {
  if (error instanceof ImagePrepareError) return error.message;
  if (error instanceof Error) return error.message || fallback;
  return fallback;
}

/**
 * Drives slide image upload, external import, and removal. The chosen file is
 * shown immediately through an object URL; on success the saved slide replaces
 * it, on failure the previous visual returns with an inline error and Retry.
 * State is scoped to the slide it started on, so switching slides never shows
 * another slide's preview or error.
 */
export function useSlideImage(
  projectId: string,
  slideId: string | null,
  onApplied: (slideId: string, patch: Partial<SlideImagePatch>) => void,
  onUnauthorized: () => void,
  /** Runs a deck change after pending saves; see `runDeckChange` in SlidesTab. */
  runDeckChange: RunDeckChange,
): SlideImageController {
  const [pendingState, setPendingState] = useState<
    Scoped<PendingSlideImage | null>
  >({ slideId: null, value: null });
  const [errorState, setErrorState] = useState<Scoped<SlideImageError | null>>({
    slideId: null,
    value: null,
  });
  const [busy, setBusy] = useState(false);
  const urlRef = useRef<string | null>(null);
  const actionsRef = useRef<{
    upload?: (file: File, source: "upload" | "paste") => Promise<void>;
    importExternal?: (input: ExternalInput) => Promise<boolean>;
    remove?: () => Promise<boolean>;
  }>({});

  const pending = pendingState.slideId === slideId ? pendingState.value : null;
  const error = errorState.slideId === slideId ? errorState.value : null;

  const releaseUrl = useCallback(() => {
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    }
  }, []);

  useEffect(() => releaseUrl, [releaseUrl, slideId]);

  const endpoint = slideId
    ? `/api/projects/${projectId}/slides/${encodeURIComponent(slideId)}/image`
    : null;

  const upload = useCallback(
    async (file: File, source: "upload" | "paste") => {
      if (!endpoint || !slideId || busy) return;
      setErrorState({ slideId, value: null });
      releaseUrl();
      urlRef.current = URL.createObjectURL(file);
      setPendingState({
        slideId,
        value: { objectUrl: urlRef.current, uploading: true },
      });
      setBusy(true);

      try {
        const prepared = await prepareImageForUpload(file);
        const form = new FormData();
        form.set("file", prepared);
        form.set("source", source);
        const body = await runDeckChange<SlideImageBody>(() =>
          apiFetch(endpoint, { method: "POST", body: form }),
        );
        if (!body.slide) throw new Error("The server returned no slide.");
        onApplied(slideId, {
          storedImage: body.slide.storedImage,
          image: undefined,
          visualPreference: "image",
          visual: { activeMode: "image" },
        });
      } catch (caught) {
        if (caught instanceof ApiClientError && caught.status === 401) {
          onUnauthorized();
        } else {
          setErrorState({
            slideId,
            value: {
              message: messageFor(caught, "The image could not be uploaded."),
              retry:
                caught instanceof ImagePrepareError
                  ? null
                  : () => void actionsRef.current.upload?.(file, source),
            },
          });
        }
      } finally {
        releaseUrl();
        setPendingState({ slideId, value: null });
        setBusy(false);
      }
    },
    [busy, endpoint, onApplied, onUnauthorized, releaseUrl, runDeckChange, slideId],
  );

  const importExternal = useCallback(
    async (input: ExternalInput) => {
      if (!endpoint || !slideId) return false;
      setErrorState({ slideId, value: null });
      setBusy(true);
      try {
        const body = await runDeckChange<SlideImageBody>(() =>
          apiFetch(endpoint, {
            method: "POST",
            body: JSON.stringify({ action: "import-external", ...input }),
          }),
        );
        if (!body.slide) throw new Error("The server returned no slide.");
        onApplied(slideId, {
          storedImage: body.slide.storedImage,
          image: undefined,
          visualPreference: "image",
          visual: { activeMode: "image" },
        });
        return true;
      } catch (caught) {
        if (caught instanceof ApiClientError && caught.status === 401) {
          onUnauthorized();
          return false;
        }
        setErrorState({
          slideId,
          value: {
            message: `Image could not be loaded: ${messageFor(
              caught,
              "the image could not be imported.",
            )}`,
            retry: () => void actionsRef.current.importExternal?.(input),
          },
        });
        return false;
      } finally {
        setBusy(false);
      }
    },
    [endpoint, onApplied, onUnauthorized, runDeckChange, slideId],
  );

  const remove = useCallback(async (): Promise<boolean> => {
    if (!endpoint || !slideId) return false;
    setErrorState({ slideId, value: null });
    setBusy(true);
    try {
      await runDeckChange(() => apiFetch(endpoint, { method: "DELETE" }));
      onApplied(slideId, {
        storedImage: undefined,
        visualPreference: undefined,
        visual: undefined,
      });
      return true;
    } catch (caught) {
      if (caught instanceof ApiClientError && caught.status === 401) {
        onUnauthorized();
        return false;
      }
      setErrorState({
        slideId,
        value: {
          message: messageFor(caught, "The image could not be removed."),
          retry: () => void actionsRef.current.remove?.(),
        },
      });
      return false;
    } finally {
      setBusy(false);
    }
  }, [endpoint, onApplied, onUnauthorized, runDeckChange, slideId]);

  useEffect(() => {
    actionsRef.current = { upload, importExternal, remove };
  }, [upload, importExternal, remove]);

  return {
    slideId,
    pending,
    busy,
    error,
    upload,
    importExternal,
    remove,
    clearError: () => setErrorState({ slideId, value: null }),
  };
}
