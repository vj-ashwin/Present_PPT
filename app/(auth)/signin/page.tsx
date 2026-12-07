"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Spinner } from "@/components/ui/spinner";
import { useAuth } from "@/components/ui/use-auth";

export default function SignInPage() {
  const router = useRouter();
  const { user, loading, error, signIn } = useAuth();

  useEffect(() => {
    if (!loading && user) {
      router.replace("/dashboard");
    }
  }, [loading, router, user]);

  return (
    <main className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-2xl flex-col justify-center px-6 py-16">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-slate-500">
        Present_PPT
      </p>
      <h1 className="mt-4 text-4xl font-semibold tracking-tight text-slate-900 sm:text-5xl">
        Lecture decks that keep the teacher in control
      </h1>
      <p className="mt-6 max-w-2xl text-lg leading-8 text-slate-600">
        Sign in with Google to create your first lecture deck. Your material is
        private and stored only in your Firebase account.
      </p>

      {error ? (
        <p
          role="alert"
          className="mt-6 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          {error}
        </p>
      ) : null}

      <div className="mt-10">
        <button
          type="button"
          onClick={() => void signIn()}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 rounded-md bg-blue-700 px-8 py-3 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-400"
        >
          {loading ? (
            <>
              <Spinner />
              Checking sign-in…
            </>
          ) : (
            "Continue with Google"
          )}
        </button>
      </div>
    </main>
  );
}
