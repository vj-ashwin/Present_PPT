"use client";

import { usePathname } from "next/navigation";
import Script from "next/script";
import { useViewer } from "@/components/ads/use-viewer";
import {
  ETHICALADS_SCRIPT_URL,
  getEthicalAdsPublisherId,
  isEthicalAdRoute,
} from "@/config/ethicalads";

declare global {
  interface Window {
    ethicalads?: { load: () => void };
  }
}

/** EthicalAds allows one ad per page, placed outside the main content and above the fold. */
export function EthicalAd({
  type = "text",
  className = "",
}: {
  type?: "image" | "text";
  className?: string;
}) {
  const pathname = usePathname();
  const publisherId = getEthicalAdsPublisherId();
  const eligible = publisherId !== null && isEthicalAdRoute(pathname);
  const viewer = useViewer(eligible);
  if (!eligible || !publisherId || !viewer || viewer.isAdmin) return null;

  return (
    <aside aria-label="Advertisement" className={className}>
      {/* Keyed by path so client-side navigation gets a fresh, unloaded placement. */}
      <div
        key={pathname}
        className="bordered"
        data-ea-publisher={publisherId}
        data-ea-type={type}
        data-ea-manual="true"
        data-ea-dark-selector="html[data-theme='dark']"
      />
      {/* onReady also runs on later mounts, when the script is already loaded. */}
      <Script
        key={`load:${pathname}`}
        id="ethicalads"
        src={ETHICALADS_SCRIPT_URL}
        strategy="afterInteractive"
        onReady={() => window.ethicalads?.load()}
      />
    </aside>
  );
}
