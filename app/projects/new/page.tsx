"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { LoadingState } from "@/components/ui/loading-state";
import { Spinner } from "@/components/ui/spinner";
import { useRequireAuth } from "@/components/ui/use-auth";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import type { ProjectSummary } from "@/lib/projects/types";

export default function NewProjectPage() {
  const router = useRouter();
  const { user, loading: authLoading } = useRequireAuth();
  const [title, setTitle] = useState("");
  const [subject, setSubject] = useState("");
  const [durationMinutes, setDurationMinutes] = useState("45");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    const duration = Number(durationMinutes);
    if (!title.trim() || !subject.trim()) {
      setError("Title and subject are required.");
      return;
    }

    if (!Number.isInteger(duration) || duration < 5 || duration > 600) {
      setError("Duration must be a whole number between 5 and 600 minutes.");
      return;
    }

    setSubmitting(true);

    try {
      const response = await apiFetch("/api/projects", {
        method: "POST",
        body: JSON.stringify({
          title: title.trim(),
          subject: subject.trim(),
          durationMinutes: duration,
        }),
      });
      const body = (await response.json()) as { project?: ProjectSummary };

      if (!body.project) {
        throw new Error("The server did not return the new project.");
      }

      router.replace(`/projects/${body.project.id}`);
    } catch (submitError) {
      if (submitError instanceof ApiClientError && submitError.status === 401) {
        router.replace("/signin");
        return;
      }

      setError(
        submitError instanceof Error
          ? submitError.message
          : "The project could not be created.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (authLoading || !user) {
    return (
      <div className="mx-auto flex min-h-[calc(100dvh-3.5rem)] max-w-2xl items-center justify-center px-6">
        <LoadingState label="Loading…" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl px-6 py-12">
      <Link
        href="/projects"
        className="text-sm font-medium text-slate-600 underline-offset-4 hover:underline"
      >
        Back to projects
      </Link>
      <h1 className="mt-4 text-3xl font-semibold tracking-tight text-slate-900">
        New project
      </h1>
      <p className="mt-2 text-slate-600">
        Create one lecture deck, then add the textbook chapters, notes, videos,
        or articles it should be built from.
      </p>

      {error ? (
        <p
          role="alert"
          className="mt-6 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          {error}
        </p>
      ) : null}

      <form onSubmit={handleSubmit} className="mt-8 space-y-5">
        <div>
          <label
            htmlFor="project-title"
            className="block text-sm font-medium text-slate-700 mb-1"
          >
            Title
          </label>
          <input
            id="project-title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="e.g., Chapter 1: Introduction to Machine Learning"
            maxLength={100}
            required
            disabled={submitting}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-50"
          />
        </div>

        <div>
          <label
            htmlFor="project-subject"
            className="block text-sm font-medium text-slate-700 mb-1"
          >
            Subject / topic
          </label>
          <input
            id="project-subject"
            value={subject}
            onChange={(event) => setSubject(event.target.value)}
            placeholder="e.g., Machine Learning, Unit 1"
            maxLength={100}
            required
            disabled={submitting}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-50"
          />
        </div>

        <div>
          <label
            htmlFor="project-duration"
            className="block text-sm font-medium text-slate-700 mb-1"
          >
            Lecture duration (minutes)
          </label>
          <input
            id="project-duration"
            type="number"
            min={5}
            max={600}
            step={1}
            value={durationMinutes}
            onChange={(event) => setDurationMinutes(event.target.value)}
            required
            disabled={submitting}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-50"
          />
        </div>

        <button
          type="submit"
          disabled={submitting || !title.trim() || !subject.trim()}
          className="inline-flex items-center justify-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600"
        >
          {submitting ? (
            <>
              <Spinner />
              Creating project…
            </>
          ) : (
            "Create project"
          )}
        </button>
      </form>
    </div>
  );
}
