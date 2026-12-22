"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/ui/use-auth";
import { getAdsConfig } from "@/config/ads";
import { loadAdSense } from "@/lib/ads/load-adsense";
import { shouldShowAds, type AdDecisionInput } from "@/lib/ads/should-show-ads";
import { apiFetch } from "@/lib/api/client";
import type { QuotaSnapshot } from "@/lib/limits/quota-display";

type Viewer = Pick<AdDecisionInput, "isAdmin" | "hasOwnKey">;

/** Null until known, and stays null if a signed-in user's role cannot be read. */
function useViewer(needed: boolean): Viewer | null {
  const { user, loading } = useAuth();
  const [account, setAccount] = useState<(Viewer & { uid: string }) | null>(null);
  const uid = user?.uid;

  useEffect(() => {
    if (!needed || !uid) return;
    let cancelled = false;
    void apiFetch("/api/settings")
      .then(async (response) => {
        const body = (await response.json()) as {
          quota: QuotaSnapshot;
          hasGeminiKey?: boolean;
          hasNvidiaKey?: boolean;
        };
        if (cancelled) return;
        setAccount({
          uid,
          isAdmin: body.quota.role === "Admin",
          hasOwnKey:
            body.quota.role === "BYOK" || Boolean(body.hasGeminiKey || body.hasNvidiaKey),
        });
      })
      .catch(() => {
        // Unknown role: showing no ad is the safe outcome.
      });
    return () => {
      cancelled = true;
    };
  }, [needed, uid]);

  if (loading) return null;
  if (!uid) return { isAdmin: false, hasOwnKey: false };
  return account?.uid === uid ? account : null;
}

export function AdSlot({
  slot,
  pageReviewed,
  wordCount,
  isProduction,
}: {
  slot: string;
  pageReviewed: boolean;
  wordCount: number;
  isProduction: boolean;
}) {
  const pathname = usePathname();
  const { enabled, clientId } = getAdsConfig();
  const page = {
    pathname,
    pageReviewed,
    wordCount,
    isProduction,
    adsEnabled: enabled,
    clientIdSet: clientId !== null,
  };
  const pageEligible = shouldShowAds({
    ...page,
    isAdmin: false,
    hasOwnKey: false,
    consentReady: true,
  });
  const viewer = useViewer(pageEligible);
  const viewerEligible =
    viewer !== null && shouldShowAds({ ...page, ...viewer, consentReady: true });
  const [consentReady, setConsentReady] = useState(false);

  useEffect(() => {
    if (!viewerEligible || !clientId) return;
    let cancelled = false;
    void loadAdSense(clientId).then(() => {
      if (!cancelled) setConsentReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [viewerEligible, clientId]);

  const visible = viewer !== null && shouldShowAds({ ...page, ...viewer, consentReady });
  if (!visible || !clientId) return null;
  return <AdUnit key={`${pathname}:${slot}`} clientId={clientId} slot={slot} />;
}

function AdUnit({ clientId, slot }: { clientId: string; slot: string }) {
  const requested = useRef(false);

  useEffect(() => {
    if (requested.current) return;
    requested.current = true;
    (window.adsbygoogle ??= []).push({});
  }, []);

  return (
    <aside className="my-10 border-y border-slate-200 py-6">
      <p className="mb-2 text-xs text-slate-500">Advertisement</p>
      <ins
        className="adsbygoogle block min-h-[280px]"
        data-ad-client={clientId}
        data-ad-slot={slot}
        data-ad-format="auto"
        data-full-width-responsive="true"
      />
    </aside>
  );
}
