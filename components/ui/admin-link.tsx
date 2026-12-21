"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api/client";
import { useAuth } from "./use-auth";

/** Shown only to verified admins; the server decides, not the client. */
export function AdminLink() {
  const { user, loading } = useAuth();
  const [admin, setAdmin] = useState(false);

  useEffect(() => {
    if (loading || !user) return;
    let active = true;
    apiFetch("/api/admin/session")
      .then((response) => response.json() as Promise<{ admin?: boolean }>)
      .then((body) => active && setAdmin(body.admin === true))
      .catch(() => active && setAdmin(false));
    return () => {
      active = false;
    };
  }, [loading, user]);

  if (!user || !admin) return null;
  return (
    <Link
      href="/admin"
      className="inline-flex h-9 items-center rounded-md border border-slate-300 px-3 text-sm text-slate-700 hover:bg-slate-100"
    >
      Admin
    </Link>
  );
}