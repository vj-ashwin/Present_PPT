import { describe, expect, it, vi } from "vitest";

import {
  isPixabayHotlink,
  matchPixabayHit,
  refreshPixabayImage,
  type PixabayHit,
} from "@/lib/visuals/stock";

const hit = (id: number, user: string, tags: string): PixabayHit => ({
  id,
  user,
  tags,
  pageURL: `https://pixabay.com/photos/x-${id}/`,
  webformatURL: `https://pixabay.com/get/fresh${id}_640.jpg`,
  largeImageURL: `https://pixabay.com/get/fresh${id}_1280.jpg`,
});

const stored = {
  title:
    "photovoltaic, nature, photovoltaic system, solar system, solar, solar energy, solar cell, power gen…",
  attribution: "Image by andreas160578 on Pixabay",
};

describe("Pixabay hotlink refresh", () => {
  it("recognises temporary Pixabay API links only", () => {
    expect(isPixabayHotlink("https://pixabay.com/get/gabc_1280.jpg")).toBe(true);
    expect(isPixabayHotlink("https://cdn.pixabay.com/photo/2017/a.jpg")).toBe(false);
    expect(isPixabayHotlink(undefined)).toBe(false);
  });

  it("matches the same author with the most shared tags", () => {
    const hits = [
      hit(1, "someone", "photovoltaic, nature, photovoltaic system"),
      hit(2, "andreas160578", "solar, roof"),
      hit(3, "andreas160578", "photovoltaic, nature, photovoltaic system, solar system"),
    ];
    expect(matchPixabayHit(hits, stored)?.id).toBe(3);
  });

  it("refuses to guess when tags do not line up", () => {
    expect(matchPixabayHit([hit(2, "andreas160578", "solar, roof")], stored)).toBeNull();
    expect(matchPixabayHit([hit(3, "x", "photovoltaic")], { title: "a", attribution: "Someone" })).toBeNull();
  });

  it("returns fresh URLs from the API", async () => {
    vi.stubEnv("PIXABAY_API_KEY", "k");
    const fetchImpl = vi.fn(async () =>
      Response.json({ hits: [hit(3, "andreas160578", "photovoltaic, nature, photovoltaic system")] }),
    );
    const fresh = await refreshPixabayImage(stored, fetchImpl as unknown as typeof fetch);
    expect(fresh).toEqual({
      url: "https://pixabay.com/get/fresh3_1280.jpg",
      thumbnailUrl: "https://pixabay.com/get/fresh3_640.jpg",
    });
    expect(String((fetchImpl.mock.calls[0] as unknown[])[0])).toContain(
      "q=photovoltaic%20nature%20photovoltaic%20system",
    );
    vi.unstubAllEnvs();
  });
});
