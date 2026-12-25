"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useRequireAuth } from "@/components/ui/use-auth";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import type { ProjectSummary, SourceSummary } from "@/lib/projects/types";
import { isSourceBody } from "./source-upload";
import { useSourceStatus } from "./use-source-status";

interface SourcesOptions {
  projectId: string;
  onSourcesChange?: (sources: SourceSummary[]) => void;
  onQuotaRefresh?: () => void;
}

/** Loads the project's sources, keeps them live, and adds or removes them. */
export function useSources({
  projectId,
  onSourcesChange,
  onQuotaRefresh,
}: SourcesOptions) {
  const router = useRouter();
  const { user, loading: authLoading } = useRequireAuth();

  const [sources, setSources] = useState<SourceSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const hasProcessing = sources.some((source) => source.status === "processing");
  const shouldPoll = hasProcessing || pendingAction !== null;

  const applyLiveSources = useCallback(
    (next: SourceSummary[]) => {
      setSources(next);
      onSourcesChange?.(next);
    },
    [onSourcesChange],
  );
  const redirectToSignIn = useCallback(
    () => router.replace("/signin"),
    [router],
  );
  const { warning: liveWarning } = useSourceStatus({
    enabled: !authLoading && !!user && !!projectId,
    uid: user?.uid ?? null,
    projectId,
    fallbackNeeded: shouldPoll,
    onSources: applyLiveSources,
    onAuthLost: redirectToSignIn,
  });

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
      if (
        error.code === "FREE_LIMIT_ZERO" ||
        error.code === "QUOTA_EXCEEDED"
      ) {
        onQuotaRefresh?.();
      }
    }

    setActionError(
      error instanceof Error ? error.message : "The source could not be added.",
    );
  };

  const sendSourceForm = async (formData: FormData): Promise<SourceSummary> => {
    const response = await apiFetch(`/api/projects/${projectId}/sources`, {
      method: "POST",
      body: formData,
    });
    const body = (await response.json()) as { source?: SourceSummary };

    if (!body.source) {
      throw new Error("The server did not return the processed source.");
    }

    return body.source;
  };

  const sendSourceJson = async (
    payload: Record<string, unknown>,
  ): Promise<SourceSummary> => {
    const response = await apiFetch(`/api/projects/${projectId}/sources`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
    const body = (await response.json()) as { source?: SourceSummary };

    if (!body.source) {
      throw new Error("The server did not return the processed source.");
    }

    return body.source;
  };

  const submitSource = async (formData: FormData, pendingName: string) => {
    setPendingAction(pendingName);
    setActionError(null);

    try {
      const source = await sendSourceForm(formData);
      upsertSource(source);
      onQuotaRefresh?.();
      return source;
    } catch (error) {
      failAction(error);
      return null;
    } finally {
      setPendingAction(null);
    }
  };

  const removeSource = async (source: SourceSummary) => {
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

  return {
    authLoading,
    sources,
    loading,
    pageError,
    actionError,
    setActionError,
    pendingAction,
    hasProcessing,
    liveWarning,
    reload: () => setReloadKey((key) => key + 1),
    upsertSource,
    sendSourceForm,
    sendSourceJson,
    submitSource,
    removeSource,
  };
}
