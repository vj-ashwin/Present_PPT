"use client";

import Link from "next/link";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Alert } from "@/components/ui/alert";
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
    <div className="mx-auto flex min-h-[calc(100dvh-3.5rem)] max-w-2xl flex-col justify-center px-6 py-16">
      <p className="text-sm font-medium text-slate-500">
        Present_PPT
      </p>
      <h1 className="mt-4 text-4xl font-semibold tracking-tight text-slate-900 sm:text-5xl">
        Lecture decks that keep the teacher in control
      </h1>
      <p className="mt-6 max-w-2xl text-lg leading-8 text-slate-600">
        Sign in with Google to create your first lecture deck.
      </p>
      <p className="mt-4 max-w-2xl text-sm leading-6 text-slate-600">
        Your material is private to your account. It is stored in Firebase and
        Supabase, and sent to AI providers to generate your slides. See the{" "}
        <Link
          href="/privacy-policy"
          className="font-medium underline underline-offset-4 hover:text-slate-900"
        >
          privacy policy
        </Link>
        .
      </p>

      {error ? (
        <Alert tone="error" className="mt-6">
          {error}
        </Alert>
      ) : null}

      <div className="mt-10">
        <button
          type="button"
          onClick={() => void signIn()}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 rounded-md bg-blue-700 px-8 py-3 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600"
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
    </div>
  );
}
