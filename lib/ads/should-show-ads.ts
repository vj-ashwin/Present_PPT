import { ADS_ALLOWED_ROUTE_PATTERNS, MIN_WORDS_FOR_ADS } from "@/config/ads";

export interface AdDecisionInput {
  pathname: string;
  isAdmin: boolean;
  hasOwnKey: boolean;
  isProduction: boolean;
  consentReady: boolean;
  pageReviewed: boolean;
  wordCount: number;
  adsEnabled: boolean;
  clientIdSet: boolean;
}

function isAllowedRoute(pathname: string): boolean {
  return ADS_ALLOWED_ROUTE_PATTERNS.some((pattern) => {
    const prefix = pattern.slice(0, -1);
    const rest = pathname.slice(prefix.length);
    return pathname.startsWith(prefix) && rest.length > 0 && !rest.includes("/");
  });
}

export function shouldShowAds(input: AdDecisionInput): boolean {
  return (
    isAllowedRoute(input.pathname) &&
    input.pageReviewed &&
    input.wordCount >= MIN_WORDS_FOR_ADS &&
    !input.isAdmin &&
    !input.hasOwnKey &&
    input.isProduction &&
    input.adsEnabled &&
    input.clientIdSet &&
    input.consentReady
  );
}
