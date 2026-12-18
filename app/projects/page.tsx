"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { buttonClassName } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { LoadingState } from "@/components/ui/loading-state";
import { Spinner } from "@/components/ui/spinner";
import { useRequireAuth } from "@/components/ui/use-auth";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import type { ProjectSummary } from "@/lib/projects/types";

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown date";
  return new Intl.DateTimeFormat("en", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
}

export default function ProjectsPage() {
  const router = useRouter();
  const { user, loading: authLoading } = useRequireAuth();
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (authLoading || !user) return;

    let cancelled = false;

    const loadProjects = async () => {
      setLoading(true);
      setError(null);

      try {
        const response = await apiFetch("/api/projects");
        const body = (await response.json()) as { projects?: ProjectSummary[] };

        if (!cancelled) {
          setProjects(body.projects ?? []);
        }
      } catch (loadError) {
        if (cancelled) return;

        if (loadError instanceof ApiClientError && loadError.status === 401) {
          router.replace("/signin");
          return;
        }

        setError(
          loadError instanceof Error
            ? loadError.message
            : "Projects could not be loaded.",
        );
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void loadProjects();

    return () => {
      cancelled = true;
    };
  }, [authLoading, reloadKey, router, user]);

  const [pendingDelete, setPendingDelete] = useState<ProjectSummary | null>(null);

  const handleDelete = (project: ProjectSummary) => setPendingDelete(project);

  const performDelete = async (project: ProjectSummary) => {
    setPendingDelete(null);
    setDeletingId(project.id);
    setError(null);

    try {
      await apiFetch(`/api/projects/${project.id}`, { method: "DELETE" });
      setProjects((current) => current.filter((item) => item.id !== project.id));
    } catch (deleteError) {
      if (deleteError instanceof ApiClientError && deleteError.status === 401) {
        router.replace("/signin");
        return;
      }
      setError(
        deleteError instanceof Error
          ? deleteError.message
          : "The project could not be deleted.",
      );
    } finally {
      setDeletingId(null);
    }
  };

  if (authLoading || loading) {
    return (
      <main className="mx-auto flex min-h-[calc(100dvh-3.5rem)] max-w-3xl items-center justify-center px-6">
        <LoadingState label="Loading projects…" />
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-5xl px-6 py-12">
      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete project"
        description={`Delete "${pendingDelete?.title ?? ""}" and all of its sources? This cannot be undone.`}
        confirmLabel="Delete project"
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => pendingDelete && void performDelete(pendingDelete)}
      />
      <div className="flex items-start justify-between gap-6">
        <div>
          <p className="text-sm font-medium text-slate-500">
            Present_PPT
          </p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight text-slate-900">
            Your projects
          </h1>
          <p className="mt-2 text-slate-600">
            Each project is one lecture deck, with its own sources and outline.
          </p>
        </div>
        <Link
          href="/projects/new"
          className={buttonClassName("primary", "md", "shrink-0")}
        >
          New project
        </Link>
      </div>

      {error ? (
        <Alert
          tone="error"
          className="mt-6"
          action={
            <button
              type="button"
              onClick={() => setReloadKey((key) => key + 1)}
              className="font-medium underline underline-offset-4"
            >
              Try again
            </button>
          }
        >
          {error}
        </Alert>
      ) : null}

      {projects.length === 0 ? (
        <div className="mt-8 rounded-md border border-dashed border-slate-300 px-6 py-10 text-center">
          <p className="text-slate-600">
            No projects yet. Create one to add sources and build a deck.
          </p>
          <Link href="/projects/new" className={buttonClassName("primary", "md", "mt-4")}>
            Create your first project
          </Link>
        </div>
      ) : (
        <ul className="mt-8 divide-y divide-slate-200 rounded-lg border border-slate-300">
          {projects.map((project) => (
            <li
              key={project.id}
              className="flex min-h-[5.5rem] items-center justify-between gap-4 px-4 py-4"
            >
              <div className="min-w-0">
                <Link
                  href={`/projects/${project.id}`}
                  className="font-medium text-slate-900 underline-offset-4 hover:underline"
                >
                  {project.title}
                </Link>
                <p className="mt-1 text-sm text-slate-600">
                  {project.subject || "No subject"} · {project.durationMinutes}{" "}
                  minutes · created {formatDate(project.createdAt)}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-4">
                <Link
                  href={`/projects/${project.id}`}
                  className="text-sm font-medium text-blue-700 underline-offset-4 hover:underline"
                >
                  Open
                </Link>
                <button
                  type="button"
                  onClick={() => void handleDelete(project)}
                  disabled={deletingId !== null}
                  className="inline-flex items-center gap-2 text-sm font-medium text-red-700 underline underline-offset-4 hover:text-red-800 disabled:cursor-not-allowed disabled:text-slate-600"
                >
                  {deletingId === project.id ? (
                    <>
                      <Spinner className="h-3.5 w-3.5" />
                      Deleting…
                    </>
                  ) : (
                    "Delete"
                  )}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
