const PROXIED_HOSTS = new Set([
  "pixabay.com",
  "www.pixabay.com",
  "cdn.pixabay.com",
  "images.pexels.com",
]);

/**
 * Stock providers rate-limit or hotlink-block direct browser image loads. Serve
 * their images through our restricted proxy while keeping the original URL in
 * Firestore for export and attribution.
 */
export function getDisplayImageUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (
      parsed.protocol === "https:" &&
      PROXIED_HOSTS.has(parsed.hostname.toLowerCase())
    ) {
      return `/api/image-proxy?url=${encodeURIComponent(url)}`;
    }
  } catch {
    // Keep the original URL; the <img> error state handles invalid values.
  }

  return url;
}
