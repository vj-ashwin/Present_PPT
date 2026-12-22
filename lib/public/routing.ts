import { listGalleryDecks, listGuides } from "./content";

/**
 * notFound() inside these pages runs after streaming has started, which leaves
 * the status at 200. Unpublished slugs are rewritten to a path with no route
 * before rendering, so they return a real 404.
 */
export function unpublishedRewrites(root?: string): Array<{ source: string; destination: string }> {
  return [
    { base: "/guides", slugs: listGuides(root).map(({ slug }) => slug) },
    { base: "/gallery", slugs: listGalleryDecks(root).map(({ slug }) => slug) },
  ].map(({ base, slugs }) => {
    // Slugs are limited to [a-z0-9-], so they are safe inside the pattern.
    const published = slugs.length > 0 ? `(?!(?:${slugs.join("|")})$)` : "";
    return { source: `${base}/:slug(${published}[^/]+)`, destination: "/not-published" };
  });
}
