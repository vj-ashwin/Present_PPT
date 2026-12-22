"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useViewer } from "@/components/ads/use-viewer";
import { getAdsConfig } from "@/config/ads";
import { loadAdSense } from "@/lib/ads/load-adsense";
import { shouldShowAds } from "@/lib/ads/should-show-ads";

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
