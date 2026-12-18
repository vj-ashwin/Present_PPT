"use client";

import Link from "next/link";
import {
  ADD_API_KEY_CTA_LABEL,
  API_KEY_SETTINGS_HREF,
  FREE_LIMIT_ZERO_MESSAGE,
} from "@/config/limit-copy";
import {
  describeQuotaBanner,
  type QuotaSnapshot,
} from "@/lib/limits/quota-display";

interface WorkspaceQuotaBannerProps {
  quota?: QuotaSnapshot | null;
}

export function WorkspaceQuotaBanner({ quota }: WorkspaceQuotaBannerProps) {
  const display = describeQuotaBanner(quota);
  if (!display) return null;

  return (
    <div
      className={`mb-3 rounded-md border px-3 py-2 text-xs ${
        display.zero
          ? "border-amber-300 bg-amber-50 text-amber-950"
          : "border-slate-200 bg-slate-50 text-slate-700"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0">
          {display.unlimited ? (
            <strong>{display.roleLabel}</strong>
          ) : display.allZero ? (
            <strong>{FREE_LIMIT_ZERO_MESSAGE}</strong>
          ) : (
            <span>
              {display.items.map((item, index) => (
                <span key={item}>
                  {index > 0 ? " · " : ""}
                  {item}
                </span>
              ))}
            </span>
          )}
        </span>
        <span className="flex shrink-0 items-center gap-3">
          {display.blocked ? (
            <Link
              href={API_KEY_SETTINGS_HREF}
              className={`font-semibold underline underline-offset-4 ${
                display.zero
                  ? "text-amber-950 hover:text-amber-800"
                  : "text-blue-700 hover:text-blue-800"
              }`}
            >
              {ADD_API_KEY_CTA_LABEL}
            </Link>
          ) : null}
          <Link
            href={API_KEY_SETTINGS_HREF}
            className="font-medium text-blue-700 hover:text-blue-800"
          >
            View limits
          </Link>
        </span>
      </div>
      {display.zero && !display.allZero ? (
        <p className="mt-1">{FREE_LIMIT_ZERO_MESSAGE}</p>
      ) : null}
    </div>
  );
}
