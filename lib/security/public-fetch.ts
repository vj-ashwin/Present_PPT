import "server-only";

import { lookup as dnsLookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { pipeline, Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { isBlockedIp } from "./blocked-ip";

/**
 * Validates the exact addresses the socket is about to use. Checking DNS in a
 * separate step would leave a gap in which the answer can change.
 */
export const publicLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { all: true, verbatim: true }, (error, addresses) => {
    if (error) {
      callback(error, "", 0);
      return;
    }
    if (
      addresses.length === 0 ||
      addresses.some(({ address }) => isBlockedIp(address))
    ) {
      callback(new Error("The host resolves to a blocked address."), "", 0);
      return;
    }
    if (options.all) callback(null, addresses);
    else callback(null, addresses[0].address, addresses[0].family);
  });
};

function decoded(response: http.IncomingMessage): Readable {
  const encoding = response.headers["content-encoding"]?.trim().toLowerCase();
  const decoder =
    encoding === "gzip" || encoding === "x-gzip"
      ? createGunzip()
      : encoding === "deflate"
        ? createInflate()
        : encoding === "br"
          ? createBrotliDecompress()
          : null;
  if (!decoder) return response;
  // The reader sees stream errors itself; pipeline only needs a callback.
  pipeline(response, decoder, () => undefined);
  return decoder;
}

export interface PublicFetchInit {
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

export type PublicFetch = (
  url: URL,
  init?: PublicFetchInit,
) => Promise<Response>;

/** One GET without following redirects, limited to public addresses. */
export const publicFetch: PublicFetch = (url, init = {}) =>
  new Promise((resolve, reject) => {
    const literal = url.hostname.replace(/^\[|\]$/g, "");
    // Node skips the lookup hook for IP literals.
    if (isIP(literal) && isBlockedIp(literal)) {
      reject(new Error("The address is blocked."));
      return;
    }

    const client = url.protocol === "https:" ? https : http;
    const request = client.request(
      url,
      {
        headers: { "Accept-Encoding": "gzip, deflate, br", ...init.headers },
        lookup: publicLookup,
        signal: init.signal,
      },
      (response) => {
        const status = response.statusCode ?? 502;
        const headers = new Headers();
        for (const [name, value] of Object.entries(response.headers)) {
          if (value === undefined) continue;
          headers.set(name, Array.isArray(value) ? value.join(", ") : value);
        }
        if (headers.has("content-encoding")) {
          headers.delete("content-encoding");
          headers.delete("content-length");
        }

        if (status < 200 || status === 204 || status === 205 || status === 304) {
          response.resume();
          resolve(new Response(null, { status: status < 200 ? 502 : status, headers }));
          return;
        }
        resolve(
          new Response(Readable.toWeb(decoded(response)) as ReadableStream, {
            status,
            headers,
          }),
        );
      },
    );
    request.on("error", reject);
    request.end();
  });
