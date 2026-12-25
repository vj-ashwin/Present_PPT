"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

/** The admin panel dispatches this after saving so the banner updates at once. */
export const MAINTENANCE_EVENT = "present-ppt:maintenance";

const CHECK_INTERVAL_MS = 60_000;
// Shared across page changes, which remount the effect but not the module.
let lastCheckedAt = 0;

/** Admin-set notice shown above every page; hidden when there is none. */
export function MaintenanceBanner() {
  const [message, setMessage] = useState<string | null>(null);

  const pathname = usePathname();

  useEffect(() => {
    let active = true;
    const load = () => {
      lastCheckedAt = Date.now();
      fetch("/api/maintenance", { cache: "no-store" })
        .then((response) => (response.ok ? response.json() : null))
        .then((body: { message?: string | null } | null) => {
          if (active && body) setMessage(body.message ?? null);
        })
        .catch(() => undefined);
    };
    const loadIfStale = () => {
      if (Date.now() - lastCheckedAt >= CHECK_INTERVAL_MS) load();
    };
    loadIfStale();
    window.addEventListener("focus", loadIfStale);
    // The server caches settings for a few seconds, so check once more after a change.
    let retry: ReturnType<typeof setTimeout> | undefined;
    const onChanged = () => {
      load();
      clearTimeout(retry);
      retry = setTimeout(load, 6_000);
    };
    window.addEventListener(MAINTENANCE_EVENT, onChanged);
    return () => {
      active = false;
      window.removeEventListener("focus", loadIfStale);
      window.removeEventListener(MAINTENANCE_EVENT, onChanged);
      clearTimeout(retry);
    };
  }, [pathname]);

  if (!message) return null;
  return (
    <div
      role="status"
      className="border-b border-[var(--theme-warning-border)] bg-[var(--theme-warning-bg)] px-4 py-2 text-center text-sm text-[var(--theme-warning-text)]"
    >
      {message}
    </div>
  );
}