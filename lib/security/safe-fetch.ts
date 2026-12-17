import "server-only";

import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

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

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part))) {
    return true;
  }
  const [a, b, c] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

/** Expands the leading hextets of an IPv6 address for range checks. */
function ipv6Hextets(ip: string): number[] | null {
  const address = ip.split("%")[0].toLowerCase();
  const halves = address.split("::");
  if (halves.length > 2) return null;

  const parse = (segment: string): number[] | null => {
    if (!segment) return [];
    const result: number[] = [];
    for (const piece of segment.split(":")) {
      if (piece.includes(".")) {
        if (isIP(piece) !== 4) return null;
        const v4 = piece.split(".").map(Number);
        result.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
        continue;
      }
      if (!/^[0-9a-f]{1,4}$/.test(piece)) return null;
      result.push(Number.parseInt(piece, 16));
    }
    return result;
  };

  const head = parse(halves[0]);
  const tail = halves.length === 2 ? parse(halves[1]) : [];
  if (!head || !tail) return null;

  if (halves.length === 1) return head.length === 8 ? head : null;

  const missing = 8 - head.length - tail.length;
  if (missing < 1) return null;
  return [...head, ...Array(missing).fill(0), ...tail];
}

function isBlockedIpv6(ip: string): boolean {
  const h = ipv6Hextets(ip);
  if (!h) return true;

  const allZeroPrefix = h.slice(0, 5).every((value) => value === 0);
  if (allZeroPrefix && (h[5] === 0xffff || h[5] === 0)) {
    // IPv4-mapped (::ffff:a.b.c.d) and deprecated IPv4-compatible forms,
    // including :: and ::1, are judged by the embedded IPv4 address.
    const v4 = `${h[6] >> 8}.${h[6] & 255}.${h[7] >> 8}.${h[7] & 255}`;
    return isBlockedIpv4(v4);
  }
  if (h[0] === 0x64 && h[1] === 0xff9b) {
    const v4 = `${h[6] >> 8}.${h[6] & 255}.${h[7] >> 8}.${h[7] & 255}`;
    return isBlockedIpv4(v4);
  }

  return (
    (h[0] & 0xfe00) === 0xfc00 || // unique local fc00::/7
    (h[0] & 0xffc0) === 0xfe80 || // link-local fe80::/10
    (h[0] & 0xff00) === 0xff00 || // multicast
    (h[0] === 0x2001 && h[1] === 0x0db8) // documentation
  );
}

export function isBlockedIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return isBlockedIpv4(ip);
  if (family === 6) return isBlockedIpv6(ip);
  return true;
}

const BLOCKED_HOST_SUFFIXES = [".localhost", ".local", ".internal", ".lan"];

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
    throw new UnsafeUrlError("The image URL is not valid.");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UnsafeUrlError("Only http(s) image URLs are allowed.");
  }
  if (url.username || url.password) {
    throw new UnsafeUrlError("Image URLs cannot contain credentials.");
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    hostname === "localhost" ||
    hostname === "metadata.google.internal" ||
    BLOCKED_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix))
  ) {
    throw new UnsafeUrlError("That image host is not allowed.");
  }

  if (isIP(hostname)) {
    if (isBlockedIp(hostname)) {
      throw new UnsafeUrlError("That image address is not allowed.");
    }
    return url;
  }

  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(hostname);
  } catch {
    throw new RemoteImageError("The image host could not be found.");
  }
  if (addresses.length === 0 || addresses.some((a) => isBlockedIp(a.address))) {
    throw new UnsafeUrlError("That image host is not allowed.");
  }

  return url;
}

export interface SafeFetchOptions {
  maxBytes?: number;
  timeoutMs?: number;
  maxRedirects?: number;
  lookup?: HostLookup;
  fetchImpl?: typeof fetch;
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

async function readCapped(
  response: Response,
  maxBytes: number,
): Promise<Buffer> {
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > maxBytes) {
    throw new RemoteImageError("The image is too large.");
  }

  const reader = response.body?.getReader();
  if (!reader) throw new RemoteImageError("The image response was empty.");

  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new RemoteImageError("The image is too large.");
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
 * Residual risk: DNS can change between validation and connect (rebinding).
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
    fetchImpl = fetch,
    headers: extraHeaders = {},
  } = options;

  const signal = AbortSignal.timeout(timeoutMs);
  let current = await assertPublicHttpUrl(rawUrl, lookup);

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    let response: Response;
    try {
      response = await fetchImpl(current, {
        redirect: "manual",
        signal,
        cache: "no-store",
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
