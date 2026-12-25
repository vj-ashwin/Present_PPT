"use client";

import { useEffect, useState } from "react";
import { collection, onSnapshot } from "firebase/firestore";
import { apiFetch, ApiClientError } from "@/lib/api/client";
import { getFirebaseDb } from "@/lib/firebase/client";
import { toSourceSummary } from "@/lib/projects/dto";
import type { SourceSummary } from "@/lib/projects/types";

const POLL_INTERVAL_MS = 3_000;

interface UseSourceStatusOptions {
  enabled: boolean;
  uid: string | null;
  projectId: string;
  /** Keep the REST fallback alive only while something is still processing. */
  fallbackNeeded: boolean;
  onSources: (sources: SourceSummary[]) => void;
  onAuthLost: () => void;
}

/**
 * Live source status. Listens to the project's source documents (metadata
 * only; chunks and vectors stay server-only). If the listener is refused or
 * fails, falls back to polling the sources API while work is in progress.
 */
export function useSourceStatus({
  enabled,
  uid,
  projectId,
  fallbackNeeded,
  onSources,
  onAuthLost,
}: UseSourceStatusOptions): { warning: string | null } {
  const [listenerFailed, setListenerFailed] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled || !uid || !projectId) return;

    const sourcesRef = collection(
      getFirebaseDb(),
      "users",
      uid,
      "projects",
      projectId,
      "sources",
    );

    return onSnapshot(
      sourcesRef,
      (snapshot) => {
        // Offline, the listener first reports an empty cache. That is not an
        // answer, and must not clear the list loaded from the API.
        if (snapshot.empty && snapshot.metadata.fromCache) return;
        const next = snapshot.docs
          .map((doc) => toSourceSummary(doc.id, doc.data()))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        onSources(next);
        setListenerFailed(false);
        setWarning(null);
      },
      () => setListenerFailed(true),
    );
  }, [enabled, uid, projectId, onSources]);

  useEffect(() => {
    if (!enabled || !projectId || !listenerFailed || !fallbackNeeded) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const poll = async () => {
      if (document.hidden) {
        timer = setTimeout(() => void poll(), POLL_INTERVAL_MS);
        return;
      }
      try {
        const response = await apiFetch(`/api/projects/${projectId}/sources`);
        const body = (await response.json()) as { sources?: SourceSummary[] };
        if (cancelled) return;
        if (body.sources) {
          onSources(body.sources);
          setWarning(null);
        }
      } catch (error) {
        if (cancelled) return;
        if (error instanceof ApiClientError && error.status === 401) {
          cancelled = true;
          onAuthLost();
          return;
        }
        setWarning("Live progress is temporarily unavailable. Retrying…");
      } finally {
        if (!cancelled) timer = setTimeout(() => void poll(), POLL_INTERVAL_MS);
      }
    };

    timer = setTimeout(() => void poll(), 800);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [enabled, projectId, listenerFailed, fallbackNeeded, onSources, onAuthLost]);

  return { warning };
}
