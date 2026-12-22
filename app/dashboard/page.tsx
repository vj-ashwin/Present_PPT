"use client";

import Link from "next/link";
import { EthicalAd } from "@/components/ads/EthicalAd";
import { LoadingState } from "@/components/ui/loading-state";
import { useRequireAuth } from "@/components/ui/use-auth";

export default function DashboardPage() {
  const { user, loading } = useRequireAuth();

  if (loading || !user) {
    return (
      <main className="mx-auto flex min-h-[calc(100dvh-3.5rem)] max-w-3xl items-center justify-center px-6">
        <LoadingState label="Loading dashboard…" />
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-5xl px-6 py-12">
      <p className="text-sm font-medium text-slate-500">
        Present_PPT
      </p>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight text-slate-900">
        Welcome back
      </h1>
      <p className="mt-2 text-slate-600">
        Signed in as {user.displayName ?? user.email ?? "your Google account"}.
      </p>

      <div className="mt-8 grid gap-4 sm:grid-cols-2">
        <Link
          href="/projects/new"
          className="rounded-lg border border-slate-300 bg-white p-5 shadow-sm transition-colors hover:border-blue-600 hover:bg-slate-50"
        >
          <h2 className="font-semibold text-slate-900">Create a project</h2>
          <p className="mt-2 text-sm text-slate-600">
            Start a new lecture deck and add its source material.
          </p>
        </Link>
        <Link
          href="/projects"
          className="rounded-lg border border-slate-300 bg-white p-5 shadow-sm transition-colors hover:border-blue-600 hover:bg-slate-50"
        >
          <h2 className="font-semibold text-slate-900">Open your projects</h2>
          <p className="mt-2 text-sm text-slate-600">
            Review existing decks, sources, and processing status.
          </p>
        </Link>
      </div>
      <EthicalAd className="mt-8 max-w-md" />
    </main>
  );
}
