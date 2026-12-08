import type { WikimediaImage as WikimediaImageType } from "@/lib/validation/outline-schema";

export type WikimediaImage = WikimediaImageType;

export interface WikimediaSearchResult {
  images: WikimediaImage[];
  totalHits: number;
  searchTerm: string;
  offset: number;
  /** Offset to request for the next page, or undefined when exhausted. */
  nextOffset?: number;
}

const USER_AGENT =
  "Present_PPT/1.0 (https://github.com/vj-ashwin/Present_PPT; educational use)";

const BLOCKED_FILE_TITLE = /\.(pdf|djvu|djv)$/i;
const BLOCKED_URL_EXTENSION = /\.(pdf|djvu|djv)(?:[?#]|$)/i;

interface CommonsImageInfo {
  url: string;
  thumburl?: string;
  width: number;
  height: number;
  mime: string;
  extmetadata?: Record<string, { value: string }>;
}

interface CommonsPage {
  pageid: number;
  title: string;
  imageinfo?: CommonsImageInfo[];
}

interface WikipediaPageImage {
  pageid: number;
  title: string;
  index?: number;
  pageimage?: string;
  thumbnail?: { source: string; width: number; height: number };
  original?: { source: string; width: number; height: number };
}

/**
 * Wikimedia Commons search understands CirrusSearch `filetype:` filters.
 * Scanned books are PDFs/DjVus and make unusable slide images, so exclude
 * them at the source instead of relying only on post-filtering.
 */
export function buildCommonsSearchQuery(query: string): string {
  return `${query.trim()} -filetype:pdf -filetype:djvu`;
}

/**
 * Returns true for scanned books and other non-bitmap files that cannot be
 * placed on a slide.
 */
export function isBlockedImageFile(info: {
  url?: string;
  mime?: string;
  title?: string;
}): boolean {
  const mime = (info.mime ?? "").toLowerCase();
  if (mime === "application/pdf" || mime.includes("djvu")) return true;

  if (info.title && BLOCKED_FILE_TITLE.test(info.title)) return true;

  const path = (info.url ?? "").split(/[?#]/)[0];
  return BLOCKED_URL_EXTENSION.test(path);
}

export function stripHtml(value: string): string {
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/** Deduplicate by source URL while preserving result order. */
export function dedupeImages(images: WikimediaImage[]): WikimediaImage[] {
  const seen = new Set<string>();
  const unique: WikimediaImage[] = [];

  for (const image of images) {
    const key = image.url.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push(image);
  }

  return unique;
}

/**
 * Maps a Commons `imageinfo`/`extmetadata` page to our stored image shape.
 * Exported so the license/attribution mapping can be unit tested without
 * calling the live MediaWiki API.
 */
export function mapCommonsImage(page: CommonsPage): WikimediaImage | null {
  const info = page.imageinfo?.[0];
  if (!info) return null;
  if (isBlockedImageFile({ url: info.url, mime: info.mime, title: page.title })) {
    return null;
  }

  const extMeta = info.extmetadata ?? {};
  const license =
    extMeta.LicenseShortName?.value?.trim() ||
    extMeta.License?.value?.trim() ||
    "Unknown";
  const licenseUrl = stripHtml(extMeta.LicenseUrl?.value ?? "");
  const artist = stripHtml(extMeta.Artist?.value ?? "");
  const credit = stripHtml(extMeta.Credit?.value ?? "");
  const description = stripHtml(extMeta.ImageDescription?.value ?? "");

  const fileTitle = page.title.replace(/^File:/i, "");
  let attribution = fileTitle;
  if (artist) attribution += ` by ${artist}`;
  if (credit && credit !== artist) attribution += `, ${credit}`;
  if (license && license !== "Unknown") attribution += ` (${license})`;

  return {
    title: page.title,
    url: info.url,
    thumbnailUrl: info.thumburl ?? info.url,
    width: info.width,
    height: info.height,
    license,
    licenseUrl: /^https?:\/\//i.test(licenseUrl) ? licenseUrl : undefined,
    attribution: attribution.slice(0, 400),
    author: artist || undefined,
    description: description ? description.slice(0, 400) : undefined,
    pageId: page.pageid,
    source: "wikimedia",
  };
}

function wikipediaArticleUrl(title: string): string {
  return `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;
}

/**
 * Maps a Wikipedia `prop=pageimages` page to a slide image. When the lead
 * image comes from Commons we keep its license/author; otherwise the image is
 * attributed to the article and the article link carries the license.
 */
export function mapWikipediaLeadImage(
  page: WikipediaPageImage,
  resolvedCommonsImage?: WikimediaImage | null,
): WikimediaImage | null {
  const articleUrl = wikipediaArticleUrl(page.title);

  if (resolvedCommonsImage) {
    return {
      ...resolvedCommonsImage,
      title: resolvedCommonsImage.title || page.title,
      source: "wikipedia",
      licenseUrl: resolvedCommonsImage.licenseUrl ?? articleUrl,
      description:
        resolvedCommonsImage.description ??
        `Lead image from the Wikipedia article “${page.title}”.`,
    };
  }

  const thumbnail = page.thumbnail?.source;
  const original = page.original?.source;
  const url = original ?? thumbnail;
  if (!url) return null;
  if (isBlockedImageFile({ url, title: page.pageimage })) return null;

  return {
    title: page.title,
    url,
    thumbnailUrl: thumbnail ?? url,
    ...(page.original?.width
      ? { width: page.original.width, height: page.original.height }
      : page.thumbnail?.width
        ? { width: page.thumbnail.width, height: page.thumbnail.height }
        : {}),
    license: "See the Wikipedia article for license",
    licenseUrl: articleUrl,
    attribution: `Wikipedia article “${page.title}” (image license: see article)`,
    description: `Lead image from the Wikipedia article “${page.title}”.`,
    pageId: page.pageid,
    source: "wikipedia",
  };
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    headers: {
      "User-Agent": USER_AGENT,
      Accept: "application/json",
    },
    next: { revalidate: 3600 },
  });

  if (!response.ok) {
    throw new Error(`Wikimedia request failed: ${response.status} ${response.statusText}`);
  }

  return (await response.json()) as T;
}

/**
 * Gets detailed information about a specific Wikimedia Commons file.
 */
async function getImageDetails(title: string): Promise<WikimediaImage | null> {
  const url = `https://commons.wikimedia.org/w/api.php?action=query&prop=imageinfo|extmetadata&titles=${encodeURIComponent(title)}&iiprop=url|size|mime|thumburl&iiurlwidth=400&format=json&origin=*`;

  try {
    const data = await fetchJson<{
      query?: { pages?: Record<string, CommonsPage> };
    }>(url);

    const page = Object.values(data.query?.pages ?? {})[0];
    return page ? mapCommonsImage(page) : null;
  } catch {
    return null;
  }
}

/**
 * Searches Wikimedia Commons for bitmap images. PDF/DjVu scans are excluded
 * from both the search query and the returned results.
 */
export async function searchWikimediaCommons(
  query: string,
  limit = 10,
  offset = 0,
): Promise<WikimediaSearchResult> {
  const requested = Math.min(Math.max(limit + 4, limit), 50);
  const encodedQuery = encodeURIComponent(buildCommonsSearchQuery(query));
  const url = `https://commons.wikimedia.org/w/api.php?action=query&list=search&srsearch=${encodedQuery}&srnamespace=6&srlimit=${requested}&sroffset=${offset}&format=json&origin=*`;

  const data = await fetchJson<{
    query?: {
      search?: Array<{ title: string; pageid: number }>;
      searchinfo?: { totalhits?: number };
    };
  }>(url);

  const searchResults = (data.query?.search ?? []).filter(
    (result) => !BLOCKED_FILE_TITLE.test(result.title),
  );
  const totalHits = data.query?.searchinfo?.totalhits ?? searchResults.length;

  const images = await Promise.all(
    searchResults.map((result) => getImageDetails(result.title)),
  );

  const uniqueImages = dedupeImages(
    images.filter((img): img is WikimediaImage => img !== null),
  ).slice(0, limit);

  const nextOffset = offset + requested;
  return {
    images: uniqueImages,
    totalHits,
    searchTerm: query,
    offset,
    nextOffset: nextOffset < totalHits ? nextOffset : undefined,
  };
}

/**
 * Resolves Wikipedia article lead images (`prop=pageimages`). The lead image
 * is often a Commons file, so we look up its license before falling back to
 * an article-level attribution.
 */
export async function searchWikipediaLeadImages(
  query: string,
  limit = 5,
): Promise<WikimediaSearchResult> {
  const url = `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrnamespace=0&gsrlimit=${limit}&prop=pageimages&piprop=name|thumbnail|original&pithumbsize=800&format=json&origin=*`;

  const data = await fetchJson<{
    query?: { pages?: Record<string, WikipediaPageImage> };
  }>(url);

  const pages = Object.values(data.query?.pages ?? {}).sort(
    (a, b) => (a.index ?? 0) - (b.index ?? 0),
  );

  const images: WikimediaImage[] = [];
  for (const page of pages) {
    if (!page.pageimage && !page.thumbnail && !page.original) continue;

    const resolved = page.pageimage
      ? await getImageDetails(`File:${page.pageimage}`)
      : null;
    const image = mapWikipediaLeadImage(page, resolved);
    if (image) images.push(image);
    if (images.length >= limit) break;
  }

  return {
    images: dedupeImages(images).slice(0, limit),
    totalHits: images.length,
    searchTerm: query,
    offset: 0,
  };
}

/**
 * Combined image search used by the visual picker: filtered Commons results
 * plus Wikipedia article lead images, deduplicated by URL.
 */
export async function searchImages(
  query: string,
  limit = 12,
  offset = 0,
): Promise<WikimediaSearchResult> {
  const [commonsResult, wikipediaResult] = await Promise.allSettled([
    searchWikimediaCommons(query, limit, offset),
    offset === 0
      ? searchWikipediaLeadImages(query, Math.min(5, limit))
      : Promise.resolve({
          images: [] as WikimediaImage[],
          totalHits: 0,
          searchTerm: query,
          offset: 0,
        }),
  ]);

  if (commonsResult.status === "rejected" && wikipediaResult.status === "rejected") {
    throw new Error(
      "Image search is unavailable right now. Please try again in a moment.",
    );
  }

  const commons =
    commonsResult.status === "fulfilled"
      ? commonsResult.value
      : { images: [], totalHits: 0, offset, nextOffset: undefined };
  const wikipedia =
    wikipediaResult.status === "fulfilled"
      ? wikipediaResult.value
      : { images: [], totalHits: 0, offset: 0 };

  return {
    images: dedupeImages([...commons.images, ...wikipedia.images]).slice(0, limit),
    totalHits: commons.totalHits + wikipedia.totalHits,
    searchTerm: query,
    offset,
    nextOffset: commons.nextOffset,
  };
}

const STOP_WORDS = new Set([
  "a",
  "an",
  "the",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "being",
  "of",
  "in",
  "on",
  "at",
  "to",
  "for",
  "with",
  "from",
  "by",
  "as",
  "and",
  "or",
  "but",
  "not",
  "this",
  "that",
  "these",
  "those",
  "it",
  "its",
  "into",
  "about",
  "over",
  "under",
  "between",
  "during",
  "can",
  "could",
  "should",
  "would",
  "will",
  "may",
  "might",
  "must",
  "has",
  "have",
  "had",
  "do",
  "does",
  "did",
  "also",
  "more",
  "most",
  "than",
  "then",
  "there",
  "their",
  "they",
  "we",
  "you",
  "your",
  "our",
  "us",
  "show",
  "shows",
  "showing",
  "depict",
  "depicts",
  "depicting",
  "illustrate",
  "illustrates",
  "illustrating",
  "labeled",
  "labelled",
  "detailed",
  "slide",
  "lesson",
  "topic",
  "chapter",
  "introduction",
  "intro",
  "overview",
  "diagram",
  "diagrams",
  "illustration",
  "illustrations",
  "figure",
  "figures",
  "image",
  "images",
  "photo",
  "photos",
  "picture",
  "pictures",
  "chart",
  "charts",
  "graph",
  "graphs",
]);

/**
 * Extracts 2–4 significant words from a sentence. Search engines return far
 * better educational images for "muscle tissue" than for a full sentence like
 * "Muscle tissue is sterile.".
 */
export function extractVisualKeywords(text: string, maxWords = 4): string {
  const cap = Math.max(2, Math.min(maxWords, 4));
  const seen = new Set<string>();
  const words: string[] = [];

  for (const raw of text.replace(/[^a-zA-Z0-9\s-]/g, " ").split(/\s+/)) {
    const word = raw.trim();
    if (!word || word.length < 2) continue;

    const lower = word.toLowerCase();
    if (STOP_WORDS.has(lower) || seen.has(lower)) continue;

    seen.add(lower);
    words.push(word);
    if (words.length >= cap) break;
  }

  return words.join(" ");
}

/**
 * Context used to derive short image search queries. `subject` is the project
 * subject and helps disambiguate otherwise generic slide titles.
 */
export interface ImageSearchContext {
  title: string;
  keyPoints?: string[];
  suggestedVisual?: string;
  subject?: string;
  layoutType?: string;
}

export interface ImageSearchSuggestions {
  recent: string[];
  suggested: string[];
}

const MAX_RECENT_SUGGESTIONS = 4;
const MAX_DERIVED_SUGGESTIONS = 6;

function normalizeSearchQuery(value: string): string {
  return value.trim().replace(/\s+/g, " ").slice(0, 80);
}

/**
 * Builds useful search suggestions from the current slide plus the project
 * subject. Recent searches stay first and are never duplicated in the derived
 * suggestions.
 */
export function buildImageSearchSuggestions(
  context: ImageSearchContext,
  recentSearches: string[] = [],
): ImageSearchSuggestions {
  const normalizedRecent = recentSearches
    .map(normalizeSearchQuery)
    .filter((value) => value.length > 0);

  const seen = new Set<string>();
  const recent: string[] = [];
  for (const value of normalizedRecent) {
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    recent.push(value);
    if (recent.length >= MAX_RECENT_SUGGESTIONS) break;
  }

  const suggested: string[] = [];
  const add = (text: string) => {
    if (suggested.length >= MAX_DERIVED_SUGGESTIONS) return;
    const keywords = extractVisualKeywords(text);
    if (!keywords) return;
    const key = keywords.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    suggested.push(keywords);
  };

  add(context.suggestedVisual ?? "");
  add(context.title);

  const subject = extractVisualKeywords(context.subject ?? "");
  if (subject) add(context.subject ?? "");

  for (const point of context.keyPoints ?? []) {
    if (suggested.length >= MAX_DERIVED_SUGGESTIONS) break;
    add(point);
  }

  if (subject) {
    add(`${subject} ${extractVisualKeywords(context.suggestedVisual ?? "")}`);
  }

  return { recent, suggested: suggested.slice(0, MAX_DERIVED_SUGGESTIONS) };
}

/**
 * Builds a short visual search query from the outline's suggested-visual hint
 * first, then the slide title. Hints are already visual descriptions, so they
 * produce better results than a lecture-style title.
 */
export function buildImageSearchQuery(slide: ImageSearchContext): string {
  const fromHint = extractVisualKeywords(slide.suggestedVisual ?? "");
  if (fromHint) return fromHint;

  const fromTitle = extractVisualKeywords(slide.title);
  if (fromTitle) return fromTitle;

  const fromPoints = extractVisualKeywords((slide.keyPoints ?? []).join(" "));
  if (fromPoints) return fromPoints;

  return extractVisualKeywords(slide.subject ?? "");
}

/**
 * Validates that an image URL is accessible and returns a usable format.
 */
export async function validateImageUrl(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { method: "HEAD" });
    return (
      response.ok &&
      response.headers.get("content-type")?.startsWith("image/") === true
    );
  } catch {
    return false;
  }
}
