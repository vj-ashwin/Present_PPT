import type { Metadata } from "next";
import { getAdsenseAccount, getSiteUrl, SITE_NAME } from "./site";

/** Metadata for crawlable pages. Never use it on app routes: it carries the AdSense meta tag. */
export function publicMetadata({
  title,
  description,
  path,
}: {
  title: string;
  description: string;
  path: string;
}): Metadata {
  const url = `${getSiteUrl()}${path === "/" ? "" : path}`;
  const fullTitle = path === "/" ? title : `${title} | ${SITE_NAME}`;
  const adsenseAccount = getAdsenseAccount();

  return {
    title: { absolute: fullTitle },
    description,
    alternates: { canonical: url },
    openGraph: {
      title: fullTitle,
      description,
      url,
      siteName: SITE_NAME,
      type: "website",
    },
    ...(adsenseAccount
      ? { other: { "google-adsense-account": adsenseAccount } }
      : {}),
  };
}

export const NOINDEX_METADATA: Metadata = {
  robots: { index: false, follow: false },
};
