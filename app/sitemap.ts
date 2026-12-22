import type { MetadataRoute } from "next";
import { listGalleryDecks, listGuides } from "@/lib/public/content";
import { getSiteUrl } from "@/lib/public/site";

export default function sitemap(): MetadataRoute.Sitemap {
  const siteUrl = getSiteUrl();
  const guides = listGuides();
  const decks = listGalleryDecks();

  return [
    { url: siteUrl },
    ...["/about", "/contact", "/privacy-policy", "/terms"].map((route) => ({
      url: `${siteUrl}${route}`,
    })),
    // Empty list pages have no publisher content worth indexing.
    ...(guides.length > 0 ? [{ url: `${siteUrl}/guides` }] : []),
    ...guides.map((guide) => ({
      url: `${siteUrl}/guides/${guide.slug}`,
      lastModified: guide.date,
    })),
    ...(decks.length > 0 ? [{ url: `${siteUrl}/gallery` }] : []),
    ...decks.map((deck) => ({
      url: `${siteUrl}/gallery/${deck.slug}`,
      lastModified: deck.date,
    })),
  ];
}
