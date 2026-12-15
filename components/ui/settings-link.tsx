"use client";

import Link from "next/link";
import { Settings } from "lucide-react";
import { useAuth } from "./use-auth";

export function SettingsLink() {
  const { user, loading } = useAuth();
  if (loading || !user) return null;

  return (
    <Link
      href="/settings"
      aria-label="Settings"
      title="Settings"
      className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-slate-300 text-slate-700 hover:bg-slate-100"
    >
      <Settings className="h-4 w-4" aria-hidden="true" />
    </Link>
  );
}
