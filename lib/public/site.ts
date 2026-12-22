import { z } from "zod";
import { LEGAL } from "@/config/legal";

export const SITE_NAME = "Present_PPT";

/** Public origin without a trailing slash; used for canonical URLs and the sitemap. */
export function getSiteUrl(): string {
  const configured =
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : "http://localhost:3000");
  return configured.replace(/\/+$/, "");
}

export function getContactEmail(): string {
  const parsed = z.email().safeParse(process.env.CONTACT_EMAIL?.trim());
  return parsed.success ? parsed.data : LEGAL.contactEmail;
}

export function getAdsenseAccount(): string | null {
  return process.env.NEXT_PUBLIC_ADSENSE_ACCOUNT?.trim() || null;
}
