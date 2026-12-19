"use client";

import { useEffect, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import { useTheme } from "@/lib/theme/theme-provider";
import type { ThemePreference } from "@/lib/theme/theme";
import { LoadingState } from "@/components/ui/loading-state";
import { useRequireAuth } from "@/components/ui/use-auth";
import {
  ADD_API_KEY_CTA_LABEL,
  FREE_LIMIT_ZERO_MESSAGE,
  isFreeTierFullyDisabled,
  type LimitCounters,
  type QuotaAction,
} from "@/config/limit-copy";
import {
  describeQuotaMeter,
  type QuotaSnapshot,
} from "@/lib/limits/quota-display";

interface SettingsResponse {
  role?: "admin" | "byok" | "free";
  hasGeminiKey?: boolean;
  maskedGeminiKey?: string | null;
  hasNvidiaKey?: boolean;
  maskedNvidiaKey?: string | null;
  keyTiers?: Array<{
    tier: "T1" | "T2" | "T3";
    provider: "gemini" | "nvidia";
    configured: boolean;
    cooldownSeconds: number;
    reason: "exhausted" | "invalid-key" | null;
  }>;
  profile: {
    uid: string;
    name: string | null;
    email: string | null;
    emailVerified: boolean;
  };
  quota: QuotaSnapshot & {
    date: string;
    resetZone: "Asia/Kolkata";
    limits: LimitCounters;
  };
}

const APPEARANCE_OPTIONS: Array<{
  value: ThemePreference;
  label: string;
  description: string;
  Icon: typeof Sun;
}> = [
  {
    value: "light",
    label: "Light",
    description: "Always use light mode.",
    Icon: Sun,
  },
  {
    value: "dark",
    label: "Dark",
    description: "Always use dark mode.",
    Icon: Moon,
  },
  {
    value: "system",
    label: "System",
    description: "Match your device theme.",
    Icon: Monitor,
  },
];

function RemainingMeter({
  quota,
  action,
}: {
  quota: QuotaSnapshot;
  action: QuotaAction;
}) {
  const display = describeQuotaMeter(quota, action);
  return (
    <div
      className={`rounded-lg border p-4 ${
        display.zero ? "border-amber-300 bg-amber-50" : "border-slate-200"
      }`}
    >
      <p className="text-sm text-slate-600">{display.label}</p>
      <p
        className={`mt-1 text-2xl font-semibold ${
          display.zero ? "text-amber-950" : "text-slate-900"
        }`}
      >
        {display.primary}
      </p>
      {display.caption ? (
        <p className="mt-1 text-xs text-slate-500">{display.caption}</p>
      ) : null}
    </div>
  );
}

export default function SettingsPage() {
  const { user, loading, signOut } = useRequireAuth();
  const {
    preference,
    resolvedTheme,
    syncError,
    setPreference,
  } = useTheme();
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [geminiKey, setGeminiKey] = useState("");
  const [nvidiaKey, setNvidiaKey] = useState("");
  const [busyProvider, setBusyProvider] = useState<"gemini" | "nvidia" | null>(null);
  const [keyMessage, setKeyMessage] = useState<string | null>(null);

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

  const reloadSettings = async () => {
    setError(null);
    try {
      const response = await apiFetch("/api/settings");
      setSettings((await response.json()) as SettingsResponse);
    } catch (caught) {
      setError(caught instanceof ApiClientError ? caught.message : "Could not load settings.");
    }
  };

  const verifyAndSave = async (provider: "gemini" | "nvidia") => {
    const apiKey = provider === "gemini" ? geminiKey.trim() : nvidiaKey.trim();
    if (!apiKey) {
      setKeyMessage(`Enter a ${provider === "gemini" ? "Gemini" : "NVIDIA"} API key first.`);
      return;
    }

    setBusyProvider(provider);
    setKeyMessage(null);
    try {
      const testResponse = await apiFetch("/api/settings/test-key", {
        method: "POST",
        body: JSON.stringify({ provider, apiKey }),
      });
      const testBody = (await testResponse.json()) as { valid?: boolean };
      if (!testBody.valid) {
        setKeyMessage("The API key was rejected. Check it and try again.");
        return;
      }

      await apiFetch("/api/settings", {
        method: "POST",
        body: JSON.stringify({ provider, apiKey }),
      });
      setGeminiKey("");
      setNvidiaKey("");
      setKeyMessage(`${provider === "gemini" ? "Gemini" : "NVIDIA"} key verified and saved.`);
      await reloadSettings();
    } catch (caught) {
      setKeyMessage(caught instanceof ApiClientError ? caught.message : "Could not verify or save the key.");
    } finally {
      setBusyProvider(null);
    }
  };

  const removeKeys = async () => {
    setBusyProvider("gemini");
    setKeyMessage(null);
    try {
      await apiFetch("/api/settings", { method: "DELETE" });
      setGeminiKey("");
      setNvidiaKey("");
      const limitsDisabled =
        settings?.quota.limits &&
        isFreeTierFullyDisabled(settings.quota.limits);
      setKeyMessage(
        limitsDisabled
          ? `Saved API keys removed. ${FREE_LIMIT_ZERO_MESSAGE}`
          : "Saved API keys removed. Free daily limits are active again.",
      );
      await reloadSettings();
    } catch (caught) {
      setKeyMessage(caught instanceof ApiClientError ? caught.message : "Could not remove API keys.");
    } finally {
      setBusyProvider(null);
    }
  };

  if (loading || !user) {
    return (
      <main className="mx-auto flex min-h-[calc(100dvh-3.5rem)] max-w-3xl items-center justify-center px-6">
        <LoadingState label="Loading settings…" />
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-5xl px-6 py-12">
      <h1 className="text-3xl font-semibold tracking-tight text-slate-900">Settings</h1>

      <section className="mt-8" aria-labelledby="appearance-heading">
        <h2 id="appearance-heading" className="text-base font-semibold text-slate-900">
          Appearance
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          Choose how Present_PPT looks on this device.
        </p>
        <fieldset className="mt-3 grid gap-3 sm:grid-cols-3">
          <legend className="sr-only">Choose an appearance theme</legend>
          {APPEARANCE_OPTIONS.map(({ value, label, description, Icon }) => {
            const selected = preference === value;
            return (
              <label
                key={value}
                className={`relative flex cursor-pointer gap-3 rounded-lg border p-4 transition-colors focus-within:ring-2 focus-within:ring-blue-500 focus-within:ring-offset-2 ${
                  selected
                    ? "border-blue-600 bg-blue-50"
                    : "border-slate-200 bg-white hover:border-slate-300"
                }`}
              >
                <input
                  type="radio"
                  name="appearance"
                  value={value}
                  checked={selected}
                  onChange={() => void setPreference(value)}
                  className="sr-only"
                />
                <Icon
                  className={`mt-0.5 h-5 w-5 shrink-0 ${
                    selected ? "text-blue-700" : "text-slate-500"
                  }`}
                  aria-hidden="true"
                />
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                    {label}
                    {value === "system" && (
                      <span className="text-xs font-normal text-slate-500">(Default)</span>
                    )}
                  </span>
                  <span className="mt-1 block text-xs text-slate-600">
                    {description}
                  </span>
                  {value === "system" && (
                    <span className="mt-2 inline-flex items-center gap-1.5 text-xs text-slate-500" aria-live="polite">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                      Currently {resolvedTheme === "dark" ? "Dark" : "Light"}
                    </span>
                  )}
                </span>
              </label>
            );
          })}
        </fieldset>
        {syncError && (
          <p className="mt-2 text-sm text-red-700" role="status">
            {syncError} Your choice is still active on this device.
          </p>
        )}
      </section>

      {error && (
        <div className="mt-6 rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-800" role="alert">
          {error}
        </div>
      )}

      {settings ? (
        <div className="mt-8 space-y-8">
          <section>
            <h2 className="text-base font-semibold text-slate-900">Profile</h2>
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
              <h2 className="text-base font-semibold text-slate-900">Daily limits &amp; usage</h2>
              <p className="text-xs text-slate-500">Resets midnight IST</p>
            </div>
            {settings.quota.role === "Free Tier" &&
            settings.quota.limits &&
            isFreeTierFullyDisabled(settings.quota.limits) ? (
              <div
                role="status"
                className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
              >
                <p className="font-semibold">{FREE_LIMIT_ZERO_MESSAGE}</p>
                <a
                  href="#api-keys"
                  className="mt-2 inline-block font-semibold underline underline-offset-4 hover:text-amber-800"
                >
                  {ADD_API_KEY_CTA_LABEL}
                </a>
              </div>
            ) : null}
            {settings.quota.role === "Free Tier" &&
            settings.quota.limits &&
            !isFreeTierFullyDisabled(settings.quota.limits) ? (
              <p className="mt-2 text-sm text-slate-600">
                {settings.quota.remaining.pptCount} of{" "}
                {settings.quota.limits.pptCount} decks left today.{" "}
                <a href="#api-keys" className="font-medium underline underline-offset-4">
                  Add your own API key
                </a>{" "}
                for unlimited use.
              </p>
            ) : null}
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
              <RemainingMeter quota={settings.quota} action="ppt" />
              <RemainingMeter quota={settings.quota} action="outline" />
              <RemainingMeter quota={settings.quota} action="source" />
              <RemainingMeter quota={settings.quota} action="regen" />
              <RemainingMeter quota={settings.quota} action="aiCall" />
            </div>
          </section>

          {settings.role === "admin" && settings.keyTiers ? (
            <section aria-labelledby="key-tiers-heading">
              <h2 id="key-tiers-heading" className="text-base font-semibold text-slate-900">
                Server key tiers
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                Requests use T1, then T2; only admins reach T3. Keys are never shown.
              </p>
              <table className="mt-3 w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs text-slate-600">
                    <th className="py-1 font-medium">Tier</th>
                    <th className="py-1 font-medium">Provider</th>
                    <th className="py-1 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {settings.keyTiers.map((row) => (
                    <tr key={`${row.tier}-${row.provider}`} className="border-b border-slate-100">
                      <td className="py-1.5">{row.tier}</td>
                      <td className="py-1.5">{row.provider === "gemini" ? "Gemini" : "NVIDIA"}</td>
                      <td className="py-1.5">
                        {!row.configured
                          ? "Not configured"
                          : row.cooldownSeconds > 0
                            ? `${row.reason === "invalid-key" ? "Key rejected" : "Quota used"}; retry in ${row.cooldownSeconds}s`
                            : "Available"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ) : null}

          <section id="api-keys">
            <h2 className="text-base font-semibold text-slate-900">API keys</h2>
            <div className="mt-3 space-y-4 rounded-lg border border-slate-200 p-4">
              {keyMessage && (
                <p className="rounded-md bg-slate-50 p-3 text-sm text-slate-700" role="status">
                  {keyMessage}
                </p>
              )}

              <div>
                <div className="flex items-center justify-between gap-3">
                  <label htmlFor="gemini-api-key" className="text-sm font-medium text-slate-800">Gemini API key</label>
                  {settings.hasGeminiKey && (
                    <span className="rounded-full bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-700">
                      Saved {settings.maskedGeminiKey}
                    </span>
                  )}
                </div>
                <div className="mt-2 flex gap-2">
                  <input
                    id="gemini-api-key"
                    type="password"
                    autoComplete="off"
                    placeholder="AIza… or AQ.…"
                    value={geminiKey}
                    onChange={(event) => setGeminiKey(event.target.value)}
                    className="min-w-0 flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                  <button
                    type="button"
                    disabled={busyProvider !== null}
                    onClick={() => void verifyAndSave("gemini")}
                    className="rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
                  >
                    Verify &amp; Save
                  </button>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-3">
                  <label htmlFor="nvidia-api-key" className="text-sm font-medium text-slate-800">NVIDIA API key</label>
                  {settings.hasNvidiaKey && (
                    <span className="rounded-full bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-700">
                      Saved {settings.maskedNvidiaKey}
                    </span>
                  )}
                </div>
                <div className="mt-2 flex gap-2">
                  <input
                    id="nvidia-api-key"
                    type="password"
                    autoComplete="off"
                    placeholder="nvapi-…"
                    value={nvidiaKey}
                    onChange={(event) => setNvidiaKey(event.target.value)}
                    className="min-w-0 flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                  <button
                    type="button"
                    disabled={busyProvider !== null}
                    onClick={() => void verifyAndSave("nvidia")}
                    className="rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
                  >
                    Verify &amp; Save
                  </button>
                </div>
              </div>

              {(settings.hasGeminiKey || settings.hasNvidiaKey) && (
                <button
                  type="button"
                  disabled={busyProvider !== null}
                  onClick={() => void removeKeys()}
                  className="rounded-md border border-red-300 px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                >
                  Remove Keys
                </button>
              )}

              <details className="rounded-md border border-slate-200 px-3 py-2">
                <summary className="cursor-pointer text-sm font-medium text-slate-800">How to Get Your Free API Key</summary>
                <div className="mt-3 space-y-4 text-sm text-slate-600">
                  <div>
                    <p className="font-medium text-slate-800">Google AI Studio (Gemini)</p>
                    <ol className="mt-1 list-decimal pl-5">
                      <li>Open <a className="text-blue-700 underline" href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">Google AI Studio</a> and sign in.</li>
                      <li>Select or create a Google Cloud project.</li>
                      <li>Choose Create API key, then copy the key (starts with <code>AIza...</code> or <code>AQ....</code>).</li>
                      <li>Paste it above, then select Verify &amp; Save.</li>
                    </ol>
                  </div>
                  <div>
                    <p className="font-medium text-slate-800">NVIDIA Build</p>
                    <ol className="mt-1 list-decimal pl-5">
                      <li>Open <a className="text-blue-700 underline" href="https://build.nvidia.com" target="_blank" rel="noreferrer">NVIDIA Build</a> and sign in.</li>
                      <li>Choose a model and open the API key / Get API Key flow.</li>
                      <li>Copy the <code>nvapi-...</code> key.</li>
                      <li>Paste it above, then select Verify &amp; Save.</li>
                    </ol>
                  </div>
                  <p>Keys are stored encrypted on the server and used only for your requests. Remove them anytime. Provider terms may apply to your content.</p>
                  <p>Content you add or generate may be processed by Google Gemini and NVIDIA NIM, or by your own provider when you use a personal API key.</p>
                </div>
              </details>
            </div>
          </section>
        </div>
      ) : !error ? (
        <div className="mt-8"><LoadingState label="Loading quota…" /></div>
      ) : null}
    </main>
  );
}
