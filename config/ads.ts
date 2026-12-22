// No "@/" imports here: next.config.ts reaches this file through lib/public/routing.

import { getEthicalAdsPublisherId } from "./ethicalads";

export const ADS_ALLOWED_ROUTE_PATTERNS = ["/guides/*", "/gallery/*"] as const;
export const MIN_WORDS_FOR_ADS = 600;

export function getAdsConfig() {
  // Next inlines NEXT_PUBLIC_* only when each name is written out in full.
  const clientId = process.env.NEXT_PUBLIC_ADSENSE_CLIENT_ID?.trim() ?? "";
  return {
    // AdSense is dormant. An EthicalAds publisher id always wins: one network per page.
    enabled:
      process.env.NEXT_PUBLIC_ADS_ENABLED === "true" && getEthicalAdsPublisherId() === null,
    clientId: /^ca-pub-\d+$/.test(clientId) ? clientId : null,
    slots: {
      guide: process.env.NEXT_PUBLIC_ADSENSE_SLOT_GUIDE?.trim() || null,
      gallery: process.env.NEXT_PUBLIC_ADSENSE_SLOT_GALLERY?.trim() || null,
    },
  };
}

/** Server only: preview deployments are production builds but must not load ads. */
export function isProductionDeployment(): boolean {
  const vercelEnv = process.env.VERCEL_ENV;
  return process.env.NODE_ENV === "production" && (!vercelEnv || vercelEnv === "production");
}
