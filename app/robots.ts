import type { MetadataRoute } from "next";
import { getSiteUrl } from "@/lib/public/site";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/projects", "/settings", "/api", "/admin"],
    },
    sitemap: `${getSiteUrl()}/sitemap.xml`,
  };
}
