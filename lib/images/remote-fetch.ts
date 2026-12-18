import "server-only";

import { RemoteImageError, safeFetchImage } from "@/lib/security/safe-fetch";
import { isPixabayHotlink } from "@/lib/visuals/stock";

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

const RETRY_DELAYS_MS = [1500, 3500];
const lastHostRequest = new Map<string, number>();
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Image hosts disagree about what they accept: some want a same-site Referer,
 * some reject any Referer, some reject non-browser agents. Trying each profile
 * in turn turns a 400/403 from one host policy into a success instead of a
 * failed export. Rate limits and timeouts are retried with backoff.
 */
const HEADER_PROFILES = (origin: string): Array<Record<string, string>> => [
  { Referer: `${origin}/` },
  {},
  { "User-Agent": BROWSER_UA, Referer: `${origin}/` },
  { "User-Agent": BROWSER_UA },
];

async function fetchWithProfile(
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
  maxBytes?: number,
): Promise<Buffer> {
  const origin = new URL(url).origin;
  for (let attempt = 0; ; attempt += 1) {
    const wait = (lastHostRequest.get(origin) ?? 0) + 600 - Date.now();
    if (wait > 0) await sleep(wait);
    lastHostRequest.set(origin, Date.now());

    try {
      const result = await safeFetchImage(url, {
        headers,
        timeoutMs,
        ...(maxBytes ? { maxBytes } : {}),
      });
      return result.bytes;
    } catch (error) {
      const retryable = error instanceof RemoteImageError && error.retryable;
      if (!retryable || attempt >= RETRY_DELAYS_MS.length) throw error;
      await sleep(RETRY_DELAYS_MS[attempt]);
    }
  }
}

/** Fetches one remote image, trying every header profile before giving up. */
export async function fetchRemoteImage(
  url: string,
  options: { timeoutMs?: number; maxBytes?: number } = {},
): Promise<Buffer> {
  const timeoutMs = options.timeoutMs ?? 15_000;
  let lastError: unknown = new RemoteImageError("The image could not be downloaded.");
  // Pixabay hotlinks either work with any headers or have expired for good.
  const profiles = isPixabayHotlink(url) ? [{}] : HEADER_PROFILES(new URL(url).origin);

  for (const headers of profiles) {
    try {
      return await fetchWithProfile(url, headers, timeoutMs, options.maxBytes);
    } catch (error) {
      lastError = error;
      // Blocked-address errors are never worth retrying with other headers.
      if (!(error instanceof RemoteImageError)) throw error;
    }
  }
  throw lastError;
}
