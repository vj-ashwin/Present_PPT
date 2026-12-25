"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { apiFetch, ApiClientError } from "@/lib/api/client";
import type { DeckWithMeta, Slide } from "@/lib/validation/slide-schema";
import { resolveSlideVisual } from "@/lib/visuals/resolve-slide-visual";
import type { RunDeckChange, SlideImageBody } from "./use-slide-image";

/**
 * Stock photo links expire, so linked pictures are copied into our own storage
 * in the background, one slide at a time. Each picture is tried once per visit;
 * a failure leaves the slide as it was.
 */
export function useStoreRemoteImages({
  projectId,
  deck,
  enabled,
  latestDeckRef,
  runDeckChange,
  onStored,
}: {
  projectId: string;
  deck: DeckWithMeta | null;
  enabled: boolean;
  latestDeckRef: RefObject<DeckWithMeta | null>;
  runDeckChange: RunDeckChange;
  onStored: (slideId: string, storedImage: Slide["storedImage"]) => void;
}): void {
  const attemptedRef = useRef(new Set<string>());
  const runningRef = useRef(false);
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (!enabled || !deck || runningRef.current) return;
    const slide = deck.slides.find((candidate) => {
      const visual = resolveSlideVisual(candidate);
      return (
        visual.kind === "image" &&
        visual.source.type === "remote" &&
        !attemptedRef.current.has(visual.source.url)
      );
    });
    const url = slide?.image?.url;
    if (!slide || !url) return;

    attemptedRef.current.add(url);
    runningRef.current = true;
    const endpoint = `/api/projects/${projectId}/slides/${encodeURIComponent(slide.id)}/image`;

    const store = async () => {
      const { slide: saved } = await runDeckChange<SlideImageBody>(() =>
        apiFetch(endpoint, {
          method: "POST",
          body: JSON.stringify({ action: "store-remote" }),
        }),
      );
      const current = latestDeckRef.current?.slides.find(
        (candidate) => candidate.id === slide.id,
      );
      if (saved?.storedImage && current?.image?.url === url) {
        onStored(slide.id, saved.storedImage);
      } else if (current && !current.storedImage) {
        // The picture was removed while it was being copied.
        await runDeckChange(() => apiFetch(endpoint, { method: "DELETE" }));
      }
    };

    void store()
      .catch((error: unknown) => {
        // Storage is not set up or is down, so the other pictures would fail too.
        if (error instanceof ApiClientError && error.status === 503) {
          for (const candidate of deck.slides) {
            if (candidate.image) attemptedRef.current.add(candidate.image.url);
          }
        }
      })
      .finally(() => {
        runningRef.current = false;
        setRound((value) => value + 1);
      });
  }, [deck, enabled, latestDeckRef, onStored, projectId, round, runDeckChange]);
}
