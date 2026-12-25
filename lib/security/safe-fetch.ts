import "server-only";

import { lookup as dnsLookup } from "node:dns/promises";
import { isBlockedHostname, isBlockedIp, isIpLiteral } from "./blocked-ip";
import { publicFetch, type PublicFetch } from "./public-fetch";

export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

export class RemoteImageError extends Error {
  /** True for rate limits and timeouts, which are worth retrying. */
  readonly retryable: boolean;

  constructor(message: string, retryable = false) {
    super(message);
    this.name = "RemoteImageError";
    this.retryable = retryable;
  }
}

export { isBlockedIp };

export type HostLookup = (
  hostname: string,
) => Promise<Array<{ address: string }>>;

const defaultLookup: HostLookup = (hostname) =>
  dnsLookup(hostname, { all: true, verbatim: true });

/**
 * Rejects non-http(s) URLs and any hostname that is, or resolves to, a
 * loopback, private, link-local, or cloud-metadata address.
 */
export async function assertPublicHttpUrl(
  raw: string | URL,
  lookup: HostLookup = defaultLookup,
): Promise<URL> {
  let url: URL;
  try {
    url = raw instanceof URL ? raw : new URL(raw);
  } catch {
    throw new UnsafeUrlError("The URL is not valid.");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UnsafeUrlError("Only http(s) URLs are allowed.");
  }
  if (url.username || url.password) {
    throw new UnsafeUrlError("URLs cannot contain credentials.");
  }

  const hostname = url.hostname.toLowerCase();
  if (isBlockedHostname(hostname)) {
    throw new UnsafeUrlError("That host is not allowed.");
  }
  if (isIpLiteral(hostname)) return url;

  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(hostname);
  } catch {
    throw new RemoteImageError("The host could not be found.");
  }
  if (addresses.length === 0 || addresses.some((a) => isBlockedIp(a.address))) {
    throw new UnsafeUrlError("That host is not allowed.");
  }

  return url;
}

export interface SafeFetchOptions {
  maxBytes?: number;
  timeoutMs?: number;
  maxRedirects?: number;
  lookup?: HostLookup;
  fetchImpl?: PublicFetch;
  headers?: Record<string, string>;
}

export interface SafeFetchResult {
  bytes: Buffer;
  contentType: string;
  finalUrl: string;
}

const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_REDIRECTS = 3;
const USER_AGENT =
  "Present_PPT/1.0 (https://github.com/vj-ashwin/Present_PPT; educational use)";

export async function readCapped(
  response: Response,
  maxBytes: number,
  what = "image",
): Promise<Buffer> {
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > maxBytes) {
    throw new RemoteImageError(`The ${what} is too large.`);
  }

  const reader = response.body?.getReader();
  if (!reader) throw new RemoteImageError(`The ${what} response was empty.`);

  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new RemoteImageError(`The ${what} is too large.`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/**
 * Fetches a remote image with SSRF protection: every hop (including redirects)
 * is re-validated, redirects are capped, the request has a hard timeout, and
 * the body is size-capped while streaming. The caller must still verify the
 * bytes with magic-byte detection; the Content-Type header is not trusted.
 * `publicFetch` checks the resolved address again when it connects, so a DNS
 * answer that changes in between is still rejected.
 */
export async function safeFetchImage(
  rawUrl: string,
  options: SafeFetchOptions = {},
): Promise<SafeFetchResult> {
  const {
    maxBytes = DEFAULT_MAX_BYTES,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxRedirects = DEFAULT_MAX_REDIRECTS,
    lookup = defaultLookup,
    fetchImpl = publicFetch,
    headers: extraHeaders = {},
  } = options;

  const signal = AbortSignal.timeout(timeoutMs);
  let current = await assertPublicHttpUrl(rawUrl, lookup);

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    let response: Response;
    try {
      response = await fetchImpl(current, {
        signal,
        headers: { "User-Agent": USER_AGENT, Accept: "image/*", ...extraHeaders },
      });
    } catch {
      throw new RemoteImageError(
        signal.aborted
          ? "The image took too long to download."
          : "The image could not be downloaded.",
        signal.aborted,
      );
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => undefined);
      if (!location) throw new RemoteImageError("Bad image redirect.");
      if (hop === maxRedirects) {
        throw new RemoteImageError("The image URL redirected too many times.");
      }
      current = await assertPublicHttpUrl(new URL(location, current), lookup);
      continue;
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new RemoteImageError(
        `The image host responded with status ${response.status}.`,
        response.status === 429 || response.status >= 500,
      );
    }

    try {
      const bytes = await readCapped(response, maxBytes);
      return {
        bytes,
        contentType: response.headers.get("content-type") ?? "",
        finalUrl: current.href,
      };
    } catch (error) {
      if (error instanceof RemoteImageError) throw error;
      throw new RemoteImageError(
        signal.aborted
          ? "The image took too long to download."
          : "The image could not be downloaded.",
      );
    }
  }

  throw new RemoteImageError("The image URL redirected too many times.");
}
