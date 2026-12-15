"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api/client";

interface QuotaBody {
  quota?: {
    role: "Admin" | "BYOK" | "Free Tier";
    remaining: {
      pptCount: number;
      outlineCount: number;
      sourceCount: number;
    };
  };
}

export function WorkspaceQuotaBanner() {
  const [quota, setQuota] = useState<QuotaBody["quota"]>(undefined);

  useEffect(() => {
    let cancelled = false;
    void apiFetch("/api/settings")
      .then(async (response) => {
        const body = (await response.json()) as QuotaBody;
        if (!cancelled) setQuota(body.quota);
      })
      .catch(() => {
        // The workspace remains usable; settings provides detailed errors.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!quota) return null;

  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
      <span>
        {quota.role === "Admin" || quota.role === "BYOK" ? (
          <strong>{quota.role === "Admin" ? "Admin" : "BYOK"} — unlimited</strong>
        ) : (
          <>
            <strong>PPT {quota.remaining.pptCount}</strong> left ·{" "}
            <strong>Outlines {quota.remaining.outlineCount}</strong> left ·{" "}
            <strong>Sources {quota.remaining.sourceCount}</strong> left
          </>
        )}
      </span>
      <Link href="/settings" className="font-medium text-blue-700 hover:text-blue-800">
        View limits
      </Link>
    </div>
  );
}
