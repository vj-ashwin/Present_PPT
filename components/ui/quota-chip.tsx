"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { API_KEY_SETTINGS_HREF } from "@/config/limit-copy";
import { apiFetch } from "@/lib/api/client";
import {
  describeQuotaBanner,
  type QuotaSnapshot,
} from "@/lib/limits/quota-display";
import { useAuth } from "./use-auth";

/** Workspace code dispatches this with a fresh QuotaSnapshot after every action. */
export const QUOTA_EVENT = "present-ppt:quota";

/**
 * Compact quota indicator for the app header. Unlimited roles always show a
 * label; free-tier users only see a chip when a limit is reached or nearly so.
 */
export function QuotaChip() {
  const { user } = useAuth();
  const [quota, setQuota] = useState<QuotaSnapshot | null>(null);

  const load = useCallback(() => {
    void apiFetch("/api/settings")
      .then(async (response) => {
        const body = (await response.json()) as { quota?: QuotaSnapshot };
        if (body.quota) setQuota(body.quota);
      })
      .catch(() => {
        // The chip is informational; server-side gates still enforce limits.
      });
  }, []);

  useEffect(() => {
    if (user) load();
  }, [user, load]);

  useEffect(() => {
    const onQuota = (event: Event) => {
      const detail = (event as CustomEvent<QuotaSnapshot>).detail;
      if (detail) setQuota(detail);
    };
    window.addEventListener(QUOTA_EVENT, onQuota);
    return () => window.removeEventListener(QUOTA_EVENT, onQuota);
  }, []);

  const display = user ? describeQuotaBanner(quota) : null;
  if (!display) return null;

  if (display.unlimited) {
    return (
      <Link
        href={API_KEY_SETTINGS_HREF}
        title="Usage and limits"
        className="hidden rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 sm:inline-block"
      >
        {display.roleLabel}
      </Link>
    );
  }

  if (!display.blocked && !display.low) return null;

  return (
    <Link
      href={API_KEY_SETTINGS_HREF}
      title={display.items.join(" · ")}
      className="rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100"
    >
      {display.blocked ? "Daily limit reached" : "Daily limit low"}
    </Link>
  );
}
