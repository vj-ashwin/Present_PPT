"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, ApiClientError } from "@/lib/api/client";
import type { Slide } from "@/lib/validation/slide-schema";
import type { SlidePassage } from "./slide-passages";

interface PassageState {
  key: string;
  passages: SlidePassage[];
  error: string | null;
}

/** Loads the stored source passages behind the selected slide's citations. */
export function useSlidePassages(projectId: string, slide: Slide | null | undefined) {
  const router = useRouter();
  const [state, setState] = useState<PassageState>({
    key: "",
    passages: [],
    error: null,
  });
  const [reloadKey, setReloadKey] = useState(0);

  const slideId = slide?.id ?? null;
  const citationsKey = slide ? JSON.stringify(slide.citations) : "";
  const hasCitations = (slide?.citations.length ?? 0) > 0;
  const requestKey =
    slideId && hasCitations ? `${slideId}|${citationsKey}|${reloadKey}` : "";

  useEffect(() => {
    if (!requestKey || !slideId) return;

    let cancelled = false;

    apiFetch(
      `/api/projects/${projectId}/slides?slideId=${encodeURIComponent(slideId)}`,
    )
      .then(async (response) => (await response.json()) as { passages?: unknown })
      .then((data) => {
        if (cancelled) return;
        setState({
          key: requestKey,
          passages: Array.isArray(data.passages)
            ? (data.passages as SlidePassage[])
            : [],
          error: null,
        });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (error instanceof ApiClientError && error.status === 401) {
          router.replace("/signin");
          return;
        }
        setState({
          key: requestKey,
          passages: [],
          error:
            error instanceof Error
              ? error.message
              : "Failed to load source passages.",
        });
      });

    return () => {
      cancelled = true;
    };
  }, [projectId, slideId, requestKey, router]);

  const current = state.key === requestKey;
  return {
    passages: current ? state.passages : [],
    loading: Boolean(requestKey) && !current,
    error: current ? state.error : null,
    hasCitations,
    reload: () => setReloadKey((value) => value + 1),
  };
}
