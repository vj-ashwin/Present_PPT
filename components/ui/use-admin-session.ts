"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api/client";
import { useAuth } from "./use-auth";

// The header shows the link in two places; they share one request per user.
let session: { uid: string; request: Promise<boolean> } | null = null;

function loadAdminSession(uid: string): Promise<boolean> {
  if (session?.uid === uid) return session.request;
  const request = apiFetch("/api/admin/session")
    .then((response) => response.json() as Promise<{ admin?: boolean }>)
    .then((body) => body.admin === true)
    .catch(() => {
      session = null;
      return false;
    });
  session = { uid, request };
  return request;
}

/** True only for verified admins; the server decides, not the client. */
export function useAdminSession(): boolean {
  const { user, loading } = useAuth();
  const uid = user?.uid;
  const [adminUid, setAdminUid] = useState<string | null>(null);

  useEffect(() => {
    if (loading || !uid) return;
    let active = true;
    void loadAdminSession(uid).then((admin) => {
      if (active) setAdminUid(admin ? uid : null);
    });
    return () => {
      active = false;
    };
  }, [loading, uid]);

  return Boolean(uid) && adminUid === uid;
}
