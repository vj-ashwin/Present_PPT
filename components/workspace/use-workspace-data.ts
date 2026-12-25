"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { QUOTA_EVENT } from "@/components/ui/quota-chip";
import { useRequireAuth } from "@/components/ui/use-auth";
import { fetchAccount } from "@/lib/api/account";
import { apiFetch, ApiClientError } from "@/lib/api/client";
import type { QuotaSnapshot } from "@/lib/limits/quota-display";
import { readDeckSlideCount } from "@/lib/projects/deck-summary";
import type { ProjectSummary, SourceSummary } from "@/lib/projects/types";
import type { DeckWithMeta } from "@/lib/validation/slide-schema";
import {
  toDeckWithMeta,
  toOutlineWithMeta,
  type CenterTab,
  type DeckEntry,
  type HistoryEntry,
  type OutlineWithMeta,
} from "./workspace-data";

const DOCUMENT_TITLE_SUFFIX = " | Present_PPT";

/** Loads the project, outline, and deck, and holds them for every pane. */
export function useWorkspaceData(projectId: string, activeTab: CenterTab) {
  const router = useRouter();
  const { user, loading: authLoading } = useRequireAuth();

  const [project, setProject] = useState<ProjectSummary | null>(null);
  const [outline, setOutline] = useState<OutlineWithMeta | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [deck, setDeck] = useState<DeckWithMeta | null>(null);
  const [deckHistory, setDeckHistory] = useState<DeckEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [sourceCount, setSourceCount] = useState(0);
  const [sourceNames, setSourceNames] = useState<Record<string, string> | null>(
    null,
  );
  const [quota, setQuota] = useState<QuotaSnapshot | null>(null);

  const refreshQuota = useCallback(() => {
    void fetchAccount({ fresh: true })
      .then((body) => {
        if (body.quota) {
          setQuota(body.quota);
          window.dispatchEvent(new CustomEvent(QUOTA_EVENT, { detail: body.quota }));
        }
      })
      .catch(() => {
        // Quota display refresh must not interrupt the workspace; the server
        // quota gate still blocks unavailable actions.
      });
  }, []);

  const handleSourcesChange = useCallback((sources: SourceSummary[]) => {
    setSourceCount(sources.length);
    setSourceNames(
      Object.fromEntries(sources.map((source) => [source.id, source.name])),
    );
  }, []);

  // Load project, outline, and deck data
  useEffect(() => {
    if (authLoading || !user || !projectId) return;

    let cancelled = false;

    const loadData = async () => {
      setLoading(true);
      setError(null);
      refreshQuota();

      try {
        const [projectResponse, outlineResponse, deckResponse] = await Promise.all([
          apiFetch(`/api/projects/${projectId}`),
          apiFetch(`/api/projects/${projectId}/outline`),
          apiFetch(`/api/projects/${projectId}/slides`),
        ]);

        const projectBody = (await projectResponse.json()) as {
          project?: ProjectSummary;
        };
        const outlineBody = (await outlineResponse.json()) as {
          outline?: unknown;
          history?: unknown[];
        };
        const deckBody = (await deckResponse.json()) as {
          deck?: unknown;
          history?: unknown[];
        };

        if (cancelled) return;

        if (!projectBody.project) {
          throw new Error("The project response was incomplete.");
        }

        setProject(projectBody.project);

        if (outlineBody.outline) {
          const parsed = toOutlineWithMeta(outlineBody.outline);
          if (parsed) {
            setOutline(parsed);
          }
        }

        if (Array.isArray(outlineBody.history)) {
          setHistory(outlineBody.history as HistoryEntry[]);
        }

        if (deckBody.deck) {
          const parsed = toDeckWithMeta(deckBody.deck);
          if (parsed) {
            setDeck(parsed);
          }
        }

        if (Array.isArray(deckBody.history)) {
          setDeckHistory(
            deckBody.history
              .map((d: unknown) => {
                const record = (d ?? {}) as Record<string, unknown>;
                return {
                  versionId: typeof record.versionId === "string" ? record.versionId : "",
                  title: typeof record.title === "string" ? record.title : "Untitled deck",
                  slideCount: readDeckSlideCount(record),
                  createdAt: typeof record.createdAt === "string" ? record.createdAt : "",
                  generationProvider:
                    typeof record.generationProvider === "string"
                      ? record.generationProvider
                      : null,
                  generationModel:
                    typeof record.generationModel === "string"
                      ? record.generationModel
                      : null,
                };
              })
              .filter((d) => d.versionId),
          );
        }
      } catch (err) {
        if (!cancelled) {
          if (err instanceof ApiClientError && err.status === 401) {
            router.replace("/signin");
            return;
          }
          setError(err instanceof Error ? err.message : "Failed to load workspace.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    loadData();

    return () => {
      cancelled = true;
    };
  }, [authLoading, loadAttempt, projectId, refreshQuota, router, user]);

  // Next.js sets the generic title; the project name is known only here.
  const projectTitle = project?.title;
  useEffect(() => {
    if (projectTitle) document.title = `${projectTitle}${DOCUMENT_TITLE_SUFFIX}`;
  }, [projectTitle, activeTab]);

  const handleReloadDeck = useCallback(async () => {
    const response = await apiFetch(`/api/projects/${projectId}/slides`);
    const body = (await response.json()) as { deck?: unknown };
    const parsed = toDeckWithMeta(body.deck);
    if (!parsed) throw new Error("The stored deck could not be read.");
    setDeck(parsed);
  }, [projectId]);

  const handleApprove = () => {
    // The OutlineTab calls the API and reports the approved outline back.
    if (outline) {
      setOutline({ ...outline, approved: true });
      setHistory((entries) =>
        entries.map((entry) =>
          entry.id === outline.id ? { ...entry, approved: true } : entry,
        ),
      );
    }
  };

  return {
    project,
    setProject,
    outline,
    setOutline,
    history,
    setHistory,
    deck,
    setDeck,
    deckHistory,
    setDeckHistory,
    loading: authLoading || loading,
    error,
    retryLoad: () => setLoadAttempt((attempt) => attempt + 1),
    sourceCount,
    sourceNames,
    quota,
    refreshQuota,
    handleSourcesChange,
    handleReloadDeck,
    handleApprove,
  };
}

export type WorkspaceData = ReturnType<typeof useWorkspaceData>;
