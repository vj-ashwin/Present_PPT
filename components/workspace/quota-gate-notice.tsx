"use client";

import Link from "next/link";
import { API_KEY_SETTINGS_HREF } from "@/config/limit-copy";
import type { QuotaActionGate } from "@/lib/limits/quota-display";

interface QuotaGateNoticeProps {
  gate: QuotaActionGate;
  compact?: boolean;
  className?: string;
}

export function QuotaGateNotice({
  gate,
  compact = false,
  className = "",
}: QuotaGateNoticeProps) {
  if (!gate.blocked || !gate.message) return null;

  return (
    <div
      role="status"
      className={`rounded-md border ${
        gate.zero
          ? "border-amber-300 bg-amber-50 text-amber-950"
          : "border-slate-300 bg-slate-50 text-slate-700"
      } ${compact ? "px-3 py-2 text-xs" : "px-4 py-3 text-sm"} ${className}`}
    >
      <p>{gate.message}</p>
      {gate.ctaLabel ? (
        <Link
          href={API_KEY_SETTINGS_HREF}
          className={`mt-1.5 inline-block font-semibold underline underline-offset-4 ${
            gate.zero ? "text-amber-950 hover:text-amber-800" : "text-blue-700 hover:text-blue-800"
          }`}
        >
          {gate.ctaLabel}
        </Link>
      ) : null}
    </div>
  );
}
