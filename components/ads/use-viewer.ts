"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/components/ui/use-auth";
import { toViewer, type Viewer } from "@/lib/ads/viewer";
import { fetchAccount } from "@/lib/api/account";

/** Null until known, and stays null if a signed-in user's role cannot be read. */
export function useViewer(needed: boolean): Viewer | null {
  const { user, loading } = useAuth();
  const [account, setAccount] = useState<(Viewer & { uid: string }) | null>(null);
  const uid = user?.uid;

  useEffect(() => {
    if (!needed || !uid) return;
    let cancelled = false;
    void fetchAccount()
      .then(({ quota }) => {
        if (!cancelled && quota) setAccount({ uid, ...toViewer({ quota }) });
      })
      .catch(() => {
        // Unknown role: showing no ad is the safe outcome.
      });
    return () => {
      cancelled = true;
    };
  }, [needed, uid]);

  if (loading) return null;
  if (!uid) return { isAdmin: false };
  return account?.uid === uid ? account : null;
}
