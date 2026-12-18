import "server-only";

import type { WikimediaImage } from "@/lib/validation/outline-schema";

/**
 * Google Images through SerpApi (https://serpapi.com/google-images-api).
 * The key is server-only. SerpApi returns hotlinked third-party images, so
 * results are shown as candidates only: the teacher must pick one, and the
 * pick is imported into our own storage by the safe image import route.
 */
export interface GoogleImageSearchResult {
  images: WikimediaImage[];
  searchTerm: string;
  cached: boolean;
}

export class SerpApiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SerpApiError";
  }
}

interface SerpImageResult {
  position?: number;
  thumbnail?: string;
  original?: string;
  original_width?: number;
  original_height?: number;
  title?: string;
  source?: string;
  link?: string;
  is_product?: boolean;
}

const CACHE_TTL_MS = 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 100;
const cache = new Map<string, { at: number; images: WikimediaImage[] }>();

export function serpApiKey(): string | null {
  const key = process.env.SERP_API_KEY?.trim() || process.env.SERPAPI_API_KEY?.trim();
  return key || null;
}

export function isGoogleImageSearchEnabled(): boolean {
  return serpApiKey() !== null;
}

function cacheKey(query: string, limit: number): string {
  return `${query.trim().toLowerCase().replace(/\s+/g, " ")}|${limit}`;
}

export function readCachedGoogleImages(
  query: string,
  limit: number,
  now = Date.now(),
): WikimediaImage[] | null {
  const hit = cache.get(cacheKey(query, limit));
  if (!hit || now - hit.at > CACHE_TTL_MS) return null;
  return hit.images;
}

function writeCache(query: string, limit: number, images: WikimediaImage[]): void {
  if (cache.size >= CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(cacheKey(query, limit), { at: Date.now(), images });
}

export function clearGoogleImageCache(): void {
  cache.clear();
}

function isHttps(value: string | undefined): value is string {
  return typeof value === "string" && /^https:\/\//i.test(value);
}

function sourceLabel(result: SerpImageResult): string {
  const source = result.source?.trim();
  if (source) return source;
  try {
    return new URL(result.link ?? result.original ?? "").hostname.replace(/^www\./, "");
  } catch {
    return "an external site";
  }
}

export function mapSerpImage(result: SerpImageResult): WikimediaImage | null {
  if (!isHttps(result.original)) return null;
  const thumbnail = isHttps(result.thumbnail) ? result.thumbnail : result.original;
  const label = sourceLabel(result);

  return {
    title: result.title?.trim() || `Image from ${label}`,
    url: result.original,
    thumbnailUrl: thumbnail,
    ...(result.original_width && result.original_height
      ? {
          width: Math.round(result.original_width),
          height: Math.round(result.original_height),
        }
      : {}),
    license: "External image (verify reuse rights)",
    attribution: `Google Images result from ${label}`,
    description: result.title?.trim() || undefined,
    source: "external",
  };
}

/** Throws SerpApiError when the key is missing or the API fails. */
export async function searchGoogleImages(
  query: string,
  limit = 12,
  fetchImpl: typeof fetch = fetch,
): Promise<GoogleImageSearchResult> {
  const key = serpApiKey();
  if (!key) {
    throw new SerpApiError("Google image search is not configured.");
  }

  const trimmed = query.trim();
  const cached = readCachedGoogleImages(trimmed, limit);
  if (cached) return { images: cached, searchTerm: trimmed, cached: true };

  const params = new URLSearchParams({
    engine: "google_images",
    q: trimmed,
    api_key: key,
    safe: "active",
    num: String(Math.min(limit * 2, 40)),
  });

  let response: Response;
  try {
    response = await fetchImpl(`https://serpapi.com/search.json?${params}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
  } catch {
    throw new SerpApiError("Google image search timed out. Try again.");
  }

  if (!response.ok) {
    // Never echo the response body: it can contain the request URL with the key.
    throw new SerpApiError(
      response.status === 429
        ? "Google image search is rate limited. Try again later."
        : `Google image search failed (status ${response.status}).`,
    );
  }

  const data = (await response.json()) as {
    images_results?: SerpImageResult[];
    error?: string;
  };
  if (data.error && !data.images_results) {
    throw new SerpApiError(
      /hasn't returned any results/i.test(data.error)
        ? "No Google images found. Try different keywords."
        : "Google image search returned an error.",
    );
  }

  const seen = new Set<string>();
  const images: WikimediaImage[] = [];
  for (const raw of data.images_results ?? []) {
    const mapped = mapSerpImage(raw);
    if (!mapped || seen.has(mapped.url)) continue;
    seen.add(mapped.url);
    images.push(mapped);
    if (images.length >= limit) break;
  }

  writeCache(trimmed, limit, images);
  return { images, searchTerm: trimmed, cached: false };
}
