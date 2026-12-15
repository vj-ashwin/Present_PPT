"use client";

import Link from "next/link";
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
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        className="h-4 w-4"
      >
        <path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z" />
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06-1.86 1.86-.06-.06A1.65 1.65 0 0 0 16 18.35a1.65 1.65 0 0 0-1 .6l-.08.1V21h-2.64v-.95l-.08-.1a1.65 1.65 0 0 0-1-.6 1.65 1.65 0 0 0-1.82.33l-.06.06-1.86-1.86.06-.06A1.65 1.65 0 0 0 7.85 16a1.65 1.65 0 0 0-.6-1l-.1-.08H6.2v-2.64h.95l.1-.08a1.65 1.65 0 0 0 .6-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06 1.86-1.86.06.06A1.65 1.65 0 0 0 11.2 7.85a1.65 1.65 0 0 0 1-.6l.08-.1V6.2h2.64v.95l.08.1a1.65 1.65 0 0 0 1 .6 1.65 1.65 0 0 0 1.82-.33l.06-.06 1.86 1.86-.06.06A1.65 1.65 0 0 0 19.35 11a1.65 1.65 0 0 0 .6 1l.1.08h.95v2.64h-.95l-.1.08a1.65 1.65 0 0 0-.55 1Z" />
      </svg>
    </Link>
  );
}
