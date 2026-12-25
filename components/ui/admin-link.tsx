"use client";

import Link from "next/link";
import { useAdminSession } from "./use-admin-session";

export function AdminLink() {
  const admin = useAdminSession();
  if (!admin) return null;
  return (
    <Link
      href="/admin"
      className="inline-flex h-9 items-center rounded-md border border-slate-300 px-3 text-sm text-slate-700 hover:bg-slate-100"
    >
      Admin
    </Link>
  );
}
