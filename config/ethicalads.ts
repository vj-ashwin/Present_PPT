// No "@/" imports here: next.config.ts reaches config/ads, which imports this file.

export const ETHICALADS_SCRIPT_URL =
  "https://media.ethicalads.io/media/client/ethicalads.min.js";

export function getEthicalAdsPublisherId(): string | null {
  return process.env.NEXT_PUBLIC_ETHICALADS_PUBLISHER_ID?.trim() || null;
}

/** An allowlist, so sign-in, admin, settings and the slide workspace can never match. */
export function isEthicalAdRoute(pathname: string): boolean {
  return pathname === "/dashboard" || /^\/(guides|gallery)\/[^/]+$/.test(pathname);
}
