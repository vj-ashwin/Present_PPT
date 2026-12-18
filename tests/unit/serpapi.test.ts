import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  clearGoogleImageCache,
  isGoogleImageSearchEnabled,
  mapSerpImage,
  readCachedGoogleImages,
  searchGoogleImages,
  SerpApiError,
} from "@/lib/visuals/serpapi";

const payload = {
  images_results: [
    {
      thumbnail: "https://encrypted-tbn0.gstatic.com/t1",
      original: "https://example.edu/a.jpg",
      original_width: 800,
      original_height: 600,
      title: "OTEC plant",
      source: "example.edu",
    },
    { original: "http://insecure.example/b.jpg", title: "http only" },
    {
      thumbnail: "https://encrypted-tbn0.gstatic.com/t1",
      original: "https://example.edu/a.jpg",
      title: "duplicate",
    },
    { original: "https://other.org/c.png", title: "Other" },
  ],
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

describe("SerpApi Google Images provider", () => {
  beforeEach(() => {
    clearGoogleImageCache();
    process.env.SERP_API_KEY = "test-key";
  });

  it("is enabled only when SERP_API_KEY is set", () => {
    expect(isGoogleImageSearchEnabled()).toBe(true);
    delete process.env.SERP_API_KEY;
    delete process.env.SERPAPI_API_KEY;
    expect(isGoogleImageSearchEnabled()).toBe(false);
  });

  it("maps results with a reuse-rights label and source attribution", () => {
    const image = mapSerpImage(payload.images_results[0]);
    expect(image).toMatchObject({
      url: "https://example.edu/a.jpg",
      thumbnailUrl: "https://encrypted-tbn0.gstatic.com/t1",
      width: 800,
      height: 600,
      license: "External image (verify reuse rights)",
      attribution: "Google Images result from example.edu",
      source: "external",
    });
    expect(mapSerpImage(payload.images_results[1])).toBeNull();
  });

  it("drops non-https and duplicate results, sends the key server-side only", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(payload));
    const result = await searchGoogleImages("otec", 12, fetchImpl as unknown as typeof fetch);
    expect(result.images.map((i) => i.url)).toEqual([
      "https://example.edu/a.jpg",
      "https://other.org/c.png",
    ]);
    const url = String((fetchImpl.mock.calls[0] as unknown as [string])[0]);
    expect(url).toContain("engine=google_images");
    expect(url).toContain("api_key=test-key");
  });

  it("serves repeat searches from cache without calling SerpApi", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(payload));
    await searchGoogleImages("Same Query", 12, fetchImpl as unknown as typeof fetch);
    expect(readCachedGoogleImages("same  query", 12)).not.toBeNull();
    const again = await searchGoogleImages("same query", 12, fetchImpl as unknown as typeof fetch);
    expect(again.cached).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("reports failures without leaking the key", async () => {
    const fetchImpl = vi.fn(async () => new Response("secret api_key=test-key", { status: 401 }));
    const error = await searchGoogleImages("x", 12, fetchImpl as unknown as typeof fetch).catch((e) => e);
    expect(error).toBeInstanceOf(SerpApiError);
    expect(error.message).not.toContain("test-key");
  });

  it("fails clearly when not configured", async () => {
    delete process.env.SERP_API_KEY;
    delete process.env.SERPAPI_API_KEY;
    await expect(searchGoogleImages("x")).rejects.toThrow(/not configured/);
  });
});
