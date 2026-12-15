"use client";

import { useEffect, useState } from "react";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import { LoadingState } from "@/components/ui/loading-state";
import { useRequireAuth } from "@/components/ui/use-auth";

interface SettingsResponse {
  profile: {
    uid: string;
    name: string | null;
    email: string | null;
    emailVerified: boolean;
  };
  quota: {
    role: "Admin" | "Free Tier";
    date: string;
    resetZone: "Asia/Kolkata";
    remaining: {
      pptCount: number;
      outlineCount: number;
      sourceCount: number;
      regenCount: number;
      aiCalls: number;
    };
  };
}

function RemainingMeter({ label, remaining }: { label: string; remaining: number }) {
  const unlimited = remaining < 0;
  return (
    <div className="rounded-lg border border-slate-200 p-4">
      <p className="text-sm text-slate-600">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-slate-900">
        {unlimited ? "Unlimited" : remaining}
      </p>
      {!unlimited && <p className="mt-1 text-xs text-slate-500">remaining today</p>}
    </div>
  );
}

export default function SettingsPage() {
  const { user, loading, signOut } = useRequireAuth();
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (loading || !user) return;
    let cancelled = false;

    void apiFetch("/api/settings")
      .then(async (response) => {
        const body = (await response.json()) as SettingsResponse;
        if (!cancelled) setSettings(body);
      })
      .catch((caught: unknown) => {
        if (!cancelled) {
          setError(
            caught instanceof ApiClientError
              ? caught.message
              : "Could not load settings.",
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [loading, user]);

  if (loading || !user) {
    return (
      <main className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-3xl items-center justify-center px-6">
        <LoadingState label="Loading settings…" />
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-3xl px-6 py-12">
      <h1 className="text-3xl font-semibold tracking-tight text-slate-900">Settings</h1>

      {error && (
        <div className="mt-6 rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-800" role="alert">
          {error}
        </div>
      )}

      {settings ? (
        <div className="mt-8 space-y-8">
          <section>
            <h2 className="text-lg font-semibold text-slate-900">Profile</h2>
            <div className="mt-3 rounded-lg border border-slate-200 p-4">
              <p className="text-sm font-medium text-slate-900">
                {settings.profile.name ?? settings.profile.email ?? "Signed-in user"}
              </p>
              {settings.profile.email && (
                <p className="mt-1 text-sm text-slate-600">{settings.profile.email}</p>
              )}
              <p className="mt-2 text-sm text-slate-700">
                Role: <span className="font-semibold">{settings.quota.role}</span>
              </p>
              <button
                type="button"
                onClick={() => void signOut()}
                className="mt-4 rounded-md border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Sign out
              </button>
            </div>
          </section>

          <section>
            <div className="flex items-end justify-between gap-4">
              <h2 className="text-lg font-semibold text-slate-900">Daily limits &amp; usage</h2>
              <p className="text-xs text-slate-500">Resets midnight IST</p>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
              <RemainingMeter label="PPT decks" remaining={settings.quota.remaining.pptCount} />
              <RemainingMeter label="Outlines" remaining={settings.quota.remaining.outlineCount} />
              <RemainingMeter label="Sources" remaining={settings.quota.remaining.sourceCount} />
              <RemainingMeter label="Slide regenerations" remaining={settings.quota.remaining.regenCount} />
              <RemainingMeter label="AI calls" remaining={settings.quota.remaining.aiCalls} />
            </div>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-slate-900">API key</h2>
            <div className="mt-3 rounded-lg border border-slate-200 p-4">
              <p className="text-sm text-slate-600">
                Your own API key gateway is coming in Phase 9B.
              </p>
              <button type="button" disabled className="mt-3 rounded-md border border-slate-200 px-3 py-2 text-sm text-slate-400">
                Add API key
              </button>
            </div>
          </section>
        </div>
      ) : !error ? (
        <div className="mt-8"><LoadingState label="Loading quota…" /></div>
      ) : null}
    </main>
  );
}
