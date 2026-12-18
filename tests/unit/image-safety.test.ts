import { describe, expect, it, vi } from "vitest";
import sharp from "sharp";

vi.mock("server-only", () => ({}));

import {
  assertPublicHttpUrl,
  isBlockedIp,
  RemoteImageError,
  safeFetchImage,
  UnsafeUrlError,
} from "@/lib/security/safe-fetch";
import {
  detectImageType,
  ImageValidationError,
  prepareStoredImage,
} from "@/lib/images/process";

const publicLookup = async () => [{ address: "93.184.216.34" }];

function response(body: BodyInit | null, init: ResponseInit = {}): Response {
  return new Response(body, init);
}

describe("SSRF protection", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "169.254.169.254",
    "172.16.0.1",
    "192.168.1.1",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "::",
    "fe80::1",
    "fd00::1",
    "::ffff:127.0.0.1",
    "::ffff:a9fe:a9fe",
  ])("blocks %s", (ip) => {
    expect(isBlockedIp(ip)).toBe(true);
  });

  it("allows public addresses", () => {
    expect(isBlockedIp("93.184.216.34")).toBe(false);
    expect(isBlockedIp("2606:4700:4700::1111")).toBe(false);
  });

  it.each([
    "http://localhost/a.png",
    "http://127.0.0.1/a.png",
    "http://169.254.169.254/latest/meta-data",
    "http://metadata.google.internal/x",
    "http://[::1]/a.png",
    "ftp://example.com/a.png",
    "file:///etc/passwd",
    "https://user:pw@example.com/a.png",
  ])("rejects %s", async (url) => {
    await expect(assertPublicHttpUrl(url, publicLookup)).rejects.toBeInstanceOf(
      UnsafeUrlError,
    );
  });

  it("rejects hostnames that resolve to private addresses", async () => {
    await expect(
      assertPublicHttpUrl("https://evil.example/a.png", async () => [
        { address: "10.0.0.5" },
      ]),
    ).rejects.toBeInstanceOf(UnsafeUrlError);
  });

  it("re-checks redirects and blocks a hop to a private IP", async () => {
    const fetchImpl = vi.fn(async () =>
      response(null, {
        status: 302,
        headers: { location: "http://169.254.169.254/latest" },
      }),
    ) as unknown as typeof fetch;

    await expect(
      safeFetchImage("https://example.com/a.png", {
        lookup: publicLookup,
        fetchImpl,
      }),
    ).rejects.toBeInstanceOf(UnsafeUrlError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("allows at most 3 redirects", async () => {
    const fetchImpl = vi.fn(async () =>
      response(null, { status: 301, headers: { location: "https://example.com/n" } }),
    ) as unknown as typeof fetch;

    await expect(
      safeFetchImage("https://example.com/a.png", { lookup: publicLookup, fetchImpl }),
    ).rejects.toBeInstanceOf(RemoteImageError);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it("rejects oversized bodies by header and while streaming", async () => {
    const declared = vi.fn(async () =>
      response("x", { status: 200, headers: { "content-length": "999999" } }),
    ) as unknown as typeof fetch;
    await expect(
      safeFetchImage("https://example.com/a.png", {
        lookup: publicLookup,
        fetchImpl: declared,
        maxBytes: 1000,
      }),
    ).rejects.toThrow(/too large/);

    const streamed = vi.fn(async () =>
      response(new Uint8Array(5000), { status: 200 }),
    ) as unknown as typeof fetch;
    await expect(
      safeFetchImage("https://example.com/a.png", {
        lookup: publicLookup,
        fetchImpl: streamed,
        maxBytes: 1000,
      }),
    ).rejects.toThrow(/too large/);
  });

  it("returns bytes for a public image", async () => {
    const png = await sharp({
      create: { width: 4, height: 4, channels: 3, background: "#fff" },
    })
      .png()
      .toBuffer();
    const fetchImpl = vi.fn(async () =>
      response(new Uint8Array(png), { status: 200, headers: { "content-type": "image/png" } }),
    ) as unknown as typeof fetch;
    const result = await safeFetchImage("https://example.com/a.png", {
      lookup: publicLookup,
      fetchImpl,
    });
    expect(detectImageType(result.bytes)).toBe("png");
  });
});

describe("image validation by magic bytes", () => {
  it("rejects SVG, HTML, and a lying content type", async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    const html = Buffer.from("<html><body>not an image</body></html>");
    for (const bytes of [svg, html, Buffer.from("plain text")]) {
      expect(detectImageType(bytes)).toBeNull();
      await expect(prepareStoredImage(bytes)).rejects.toBeInstanceOf(
        ImageValidationError,
      );
    }
  });

  it("rejects GIF for uploads but converts it for external imports", async () => {
    const gif = await sharp({
      create: { width: 3, height: 3, channels: 3, background: "#f00" },
    })
      .gif()
      .toBuffer();
    await expect(prepareStoredImage(gif)).rejects.toBeInstanceOf(ImageValidationError);
    const converted = await prepareStoredImage(gif, { allowGif: true });
    expect(converted.contentType).toBe("image/png");
  });

  it("downscales large images and keeps aspect ratio", async () => {
    const big = await sharp({
      create: { width: 4000, height: 1000, channels: 3, background: "#00f" },
    })
      .jpeg()
      .toBuffer();
    const prepared = await prepareStoredImage(big);
    expect(prepared.width).toBe(1920);
    expect(prepared.height).toBe(480);
    expect(prepared.contentType).toBe("image/jpeg");
  });
});
