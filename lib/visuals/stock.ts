import type { WikimediaImage } from "@/lib/validation/outline-schema";

export type StockProvider = "pexels" | "pixabay";

export interface StockAvailability {
  pexels: boolean;
  pixabay: boolean;
}

export interface StockSearchResult {
  images: WikimediaImage[];
  totalHits: number;
  searchTerm: string;
  providers: StockProvider[];
}

const USER_AGENT =
  "Present_PPT/1.0 (https://github.com/vj-ashwin/Present_PPT; educational use)";

interface PexelsPhoto {
  id: number;
  width: number;
  height: number;
  url: string;
  photographer: string;
  photographer_url?: string;
  alt?: string;
  src: {
    original: string;
    large2x?: string;
    large?: string;
    medium?: string;
    small?: string;
  };
}

export interface PixabayHit {
  id: number;
  pageURL: string;
  webformatURL: string;
  largeImageURL?: string;
  previewURL?: string;
  imageWidth?: number;
  imageHeight?: number;
  user: string;
  tags?: string;
}

/** Server-side availability check; keys never reach the browser. */
export function getStockAvailability(): StockAvailability {
  return {
    pexels: Boolean(process.env.PEXELS_API_KEY?.trim()),
    pixabay: Boolean(process.env.PIXABAY_API_KEY?.trim()),
  };
}

export function enabledStockProviders(
  availability: StockAvailability = getStockAvailability(),
): StockProvider[] {
  const providers: StockProvider[] = [];
  if (availability.pexels) providers.push("pexels");
  if (availability.pixabay) providers.push("pixabay");
  return providers;
}

export function mapPexelsPhoto(photo: PexelsPhoto): WikimediaImage {
  return {
    title: photo.alt?.trim() || `Pexels photo ${photo.id}`,
    url: photo.src.large2x ?? photo.src.original,
    thumbnailUrl: photo.src.medium ?? photo.src.small ?? photo.src.original,
    width: photo.width,
    height: photo.height,
    license: "Pexels License",
    licenseUrl: "https://www.pexels.com/license/",
    attribution: `Photo by ${photo.photographer} on Pexels`,
    author: photo.photographer,
    description: photo.alt?.trim() || undefined,
    source: "pexels",
  };
}

export function mapPixabayPhoto(hit: PixabayHit): WikimediaImage {
  const url = hit.largeImageURL ?? hit.webformatURL;
  return {
    title: hit.tags?.trim() || `Pixabay image ${hit.id}`,
    url,
    thumbnailUrl: hit.webformatURL ?? hit.previewURL ?? url,
    ...(hit.imageWidth && hit.imageHeight
      ? { width: hit.imageWidth, height: hit.imageHeight }
      : {}),
    license: "Pixabay Content License",
    licenseUrl: "https://pixabay.com/service/license-summary/",
    attribution: `Image by ${hit.user} on Pixabay`,
    author: hit.user,
    description: hit.tags?.trim() || undefined,
    source: "pixabay",
  };
}

async function fetchJson<T>(url: string, headers: Record<string, string>): Promise<T> {
  const response = await fetch(url, {
    headers: {
      "User-Agent": USER_AGENT,
      Accept: "application/json",
      ...headers,
    },
    next: { revalidate: 3600 },
  });

  if (!response.ok) {
    throw new Error(`Stock photo search failed: ${response.status} ${response.statusText}`);
  }

  return (await response.json()) as T;
}

async function searchPexels(query: string, limit: number): Promise<WikimediaImage[]> {
  const key = process.env.PEXELS_API_KEY?.trim();
  if (!key) return [];

  const data = await fetchJson<{ photos?: PexelsPhoto[] }>(
    `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=${limit}&orientation=landscape`,
    { Authorization: key },
  );

  return (data.photos ?? []).map(mapPexelsPhoto);
}

async function searchPixabay(query: string, limit: number): Promise<WikimediaImage[]> {
  const key = process.env.PIXABAY_API_KEY?.trim();
  if (!key) return [];

  const data = await fetchJson<{ hits?: PixabayHit[] }>(
    `https://pixabay.com/api/?key=${encodeURIComponent(key)}&q=${encodeURIComponent(query)}&image_type=photo&orientation=horizontal&safesearch=true&per_page=${limit}`,
    {},
  );

  return (data.hits ?? []).map(mapPixabayPhoto);
}

const PIXABAY_HOTLINK = /^https:\/\/pixabay\.com\/get\//i;
const PIXABAY_ATTRIBUTION = /^Image by (.+) on Pixabay$/;

/**
 * Pixabay API image URLs (`pixabay.com/get/...`) are temporary: they expire
 * about a day after the search and then answer 400 to every client.
 */
export function isPixabayHotlink(url: string | undefined): boolean {
  return Boolean(url && PIXABAY_HOTLINK.test(url));
}

function splitTags(value: string): string[] {
  const truncated = /…$/.test(value.trim());
  const tags = value
    .replace(/…$/, "")
    .split(",")
    .map((tag) => tag.trim().toLowerCase())
    .filter(Boolean);
  // A truncated title may end in a partial tag that would never match.
  return truncated ? tags.slice(0, -1) : tags;
}

/**
 * Picks the hit for a stored Pixabay image: same author, and most of the
 * stored tags. Returns null instead of guessing a different picture.
 */
export function matchPixabayHit(
  hits: PixabayHit[],
  image: { title?: string; attribution?: string },
): PixabayHit | null {
  const user = image.attribution?.trim().match(PIXABAY_ATTRIBUTION)?.[1];
  const wanted = splitTags(image.title ?? "");
  if (!user || wanted.length === 0) return null;

  let best: { hit: PixabayHit; overlap: number } | null = null;
  for (const hit of hits) {
    if (hit.user !== user) continue;
    const tags = new Set(splitTags(hit.tags ?? ""));
    const overlap = wanted.filter((tag) => tags.has(tag)).length;
    if (!best || overlap > best.overlap) best = { hit, overlap };
  }
  if (!best) return null;
  return best.overlap >= Math.min(3, wanted.length) ? best.hit : null;
}

/**
 * Looks a stored Pixabay image up again through the API to get fresh,
 * downloadable URLs once the original hotlinks have expired.
 */
export async function refreshPixabayImage(
  image: { title?: string; attribution?: string },
  fetchImpl: typeof fetch = fetch,
): Promise<{ url: string; thumbnailUrl: string } | null> {
  const key = process.env.PIXABAY_API_KEY?.trim();
  const query = splitTags(image.title ?? "").slice(0, 3).join(" ");
  if (!key || !query) return null;

  const response = await fetchImpl(
    `https://pixabay.com/api/?key=${encodeURIComponent(key)}&q=${encodeURIComponent(query)}&safesearch=true&per_page=200`,
    { headers: { "User-Agent": USER_AGENT, Accept: "application/json" }, cache: "no-store" },
  );
  if (!response.ok) return null;

  const data = (await response.json()) as { hits?: PixabayHit[] };
  const hit = matchPixabayHit(data.hits ?? [], image);
  if (!hit) return null;

  const mapped = mapPixabayPhoto(hit);
  return { url: mapped.url, thumbnailUrl: mapped.thumbnailUrl };
}

/**
 * Searches every configured stock provider. A provider failure does not hide
 * results from the other provider; only a total failure throws.
 */
export async function searchStockImages(
  query: string,
  limit = 12,
): Promise<StockSearchResult> {
  const providers = enabledStockProviders();
  if (providers.length === 0) {
    throw new Error("No stock photo provider is configured.");
  }

  const searches: Array<Promise<WikimediaImage[]>> = [];
  if (providers.includes("pexels")) searches.push(searchPexels(query, limit));
  if (providers.includes("pixabay")) searches.push(searchPixabay(query, limit));

  const settled = await Promise.allSettled(searches);
  const fulfilled = settled.filter(
    (result): result is PromiseFulfilledResult<WikimediaImage[]> =>
      result.status === "fulfilled",
  );

  if (fulfilled.length === 0) {
    throw new Error("Stock photo search is unavailable right now. Please try again.");
  }

  const seen = new Set<string>();
  const images: WikimediaImage[] = [];
  for (const result of fulfilled) {
    for (const image of result.value) {
      const key = image.url.trim().toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      images.push(image);
    }
  }

  return {
    images: images.slice(0, limit),
    totalHits: images.length,
    searchTerm: query,
    providers,
  };
}
