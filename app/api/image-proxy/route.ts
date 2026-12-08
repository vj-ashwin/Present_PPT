import { NextResponse, type NextRequest } from "next/server";

export const maxDuration = 30;

const PROXIED_HOSTS = new Set([
  "pixabay.com",
  "www.pixabay.com",
  "cdn.pixabay.com",
  "images.pexels.com",
]);

const PIXABAY_HOSTS = new Set(["pixabay.com", "www.pixabay.com", "cdn.pixabay.com"]);
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_ATTEMPTS = 4;
const CACHE_MAX_ENTRIES = 60;
const CACHE_MAX_BYTES = 32 * 1024 * 1024;
const CACHE_TTL_MS = 60 * 60 * 1000;
const USER_AGENT =
  "Present_PPT/1.0 (https://github.com/vj-ashwin/Present_PPT; educational use)";

interface CachedImage {
  buffer: ArrayBuffer;
  contentType: string;
  expiresAt: number;
}

// Pixabay's CDN throttles bursts of image requests, so keep successful images
// in memory for the lifetime of the server process and retry transient 429s.
const cache = new Map<string, CachedImage>();
let cacheBytes = 0;

function deleteCacheEntry(key: string): void {
  const entry = cache.get(key);
  if (!entry) return;
  cache.delete(key);
  cacheBytes -= entry.buffer.byteLength;
}

function readCache(key: string): CachedImage | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    deleteCacheEntry(key);
    return null;
  }
  return entry;
}

function writeCache(key: string, image: Omit<CachedImage, "expiresAt">): void {
  if (image.buffer.byteLength > CACHE_MAX_BYTES) return;

  deleteCacheEntry(key);
  while (
    cache.size > 0 &&
    (cache.size >= CACHE_MAX_ENTRIES ||
      cacheBytes + image.buffer.byteLength > CACHE_MAX_BYTES)
  ) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    deleteCacheEntry(oldestKey);
  }

  cache.set(key, { ...image, expiresAt: Date.now() + CACHE_TTL_MS });
  cacheBytes += image.buffer.byteLength;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchImage(
  target: URL,
): Promise<{ buffer: ArrayBuffer; contentType: string } | null> {
  const headers: Record<string, string> = {
    "User-Agent": USER_AGENT,
    Accept: "image/*",
  };
  if (PIXABAY_HOSTS.has(target.hostname.toLowerCase())) {
    // Pixabay rejects a share of hotlink requests without a referer.
    headers.Referer = "https://pixabay.com/";
  }

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(target, { headers, cache: "no-store" });
      const contentType = response.headers.get("content-type") ?? "";

      if (response.ok && contentType.toLowerCase().startsWith("image/")) {
        const declaredLength = Number(response.headers.get("content-length") ?? 0);
        if (declaredLength > MAX_BYTES) return null;

        const bytes = await response.arrayBuffer();
        if (bytes.byteLength > MAX_BYTES) return null;

        return { buffer: bytes, contentType };
      }

      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable) return null;
    } catch {
      // Network failures are retried below.
    }

    if (attempt < MAX_ATTEMPTS) {
      await wait(250 * attempt);
    }
  }

  return null;
}

/**
 * Restricted proxy for stock-provider images. Pixabay's CDN intermittently
 * rejects direct browser image requests with 429, so the picker and slide
 * preview load these images through this route. Only the two stock CDNs are
 * allowed and only image responses are returned.
 */
export async function GET(request: NextRequest) {
  const rawUrl = request.nextUrl.searchParams.get("url");
  if (!rawUrl) {
    return new NextResponse("Missing image URL.", { status: 400 });
  }

  let target: URL;
  try {
    target = new URL(rawUrl);
  } catch {
    return new NextResponse("Invalid image URL.", { status: 400 });
  }

  if (
    target.protocol !== "https:" ||
    !PROXIED_HOSTS.has(target.hostname.toLowerCase())
  ) {
    return new NextResponse("Image host is not allowed.", { status: 400 });
  }

  const cacheKey = target.href;
  const cached = readCache(cacheKey);
  if (cached) {
    return new NextResponse(cached.buffer, {
      headers: {
        "Content-Type": cached.contentType,
        "Content-Length": String(cached.buffer.byteLength),
        "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
        "X-Image-Cache": "hit",
      },
    });
  }

  const image = await fetchImage(target);
  if (!image) {
    return new NextResponse("Image is unavailable.", { status: 502 });
  }

  writeCache(cacheKey, image);

  return new NextResponse(image.buffer, {
    headers: {
      "Content-Type": image.contentType,
      "Content-Length": String(image.buffer.byteLength),
      "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
      "X-Image-Cache": "miss",
    },
  });
}
