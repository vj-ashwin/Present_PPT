// Kept free of Node imports so browser-side URL validation can share it.

const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.|$)){4}$/;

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
        if (!IPV4.test(piece)) return null;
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

/** Accepts IPv6 with or without the brackets used in URLs. */
export function isIpLiteral(host: string): boolean {
  return IPV4.test(host) || host.includes(":");
}

/** Anything that is not a recognisable public address counts as blocked. */
export function isBlockedIp(ip: string): boolean {
  const address = ip.replace(/^\[|\]$/g, "");
  if (IPV4.test(address)) return isBlockedIpv4(address);
  if (address.includes(":")) return isBlockedIpv6(address);
  return true;
}

const BLOCKED_HOST_SUFFIXES = [".localhost", ".local", ".internal", ".lan"];

/**
 * Checks a URL host without resolving it. Expects `URL.hostname`, which has
 * already normalised forms such as 0x7f.1 to dotted decimal.
 */
export function isBlockedHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (isIpLiteral(host)) return isBlockedIp(host);
  return (
    host === "" ||
    host === "localhost" ||
    BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))
  );
}
