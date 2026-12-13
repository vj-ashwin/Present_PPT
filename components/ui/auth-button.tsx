"use client";

import Link from "next/link";
import { Spinner } from "./spinner";
import { useAuth } from "./use-auth";

export function AuthButton() {
  const { user, loading, error, signOut } = useAuth();

  if (loading) {
    return (
      <span
        className="inline-flex items-center gap-2 text-sm text-slate-500"
        aria-live="polite"
      >
        <Spinner className="h-3.5 w-3.5" />
        Checking sign-in…
      </span>
    );
  }

  if (error && !user) {
    return (
      <span className="text-sm text-red-700" title={error}>
        Sign-in unavailable
      </span>
    );
  }

  if (!user) {
    return (
      <Link
        href="/signin"
        className="rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800"
      >
        Sign in
      </Link>
    );
  }

  return (
    <div className="flex shrink-0 items-center gap-2 sm:gap-3">
      <span
        className="hidden max-w-[16rem] truncate text-sm text-slate-700 sm:inline"
        title={user.email ?? undefined}
      >
        {user.displayName ?? user.email ?? "Signed in"}
      </span>
      <button
        type="button"
        onClick={() => void signOut()}
        className="whitespace-nowrap rounded-md border border-slate-300 px-2.5 py-1.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 sm:px-3"
      >
        Sign out
      </button>
    </div>
  );
}
