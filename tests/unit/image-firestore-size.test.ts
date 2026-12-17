import { describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { randomBytes } from "node:crypto";

vi.mock("server-only", () => ({}));

import { makeThumbnailDataUrl, prepareStoredImage } from "@/lib/images/process";

describe("firestore-sized images", () => {
  it("shrinks a large noisy image under the document limit", async () => {
    const width = 1800;
    const height = 1200;
    const noise = randomBytes(width * height * 3);
    const png = await sharp(noise, { raw: { width, height, channels: 3 } })
      .png()
      .toBuffer();
    expect(png.byteLength).toBeGreaterThan(850_000);

    const stored = await prepareStoredImage(png);
    expect(stored.buffer.byteLength).toBeLessThanOrEqual(850_000);
    expect(stored.contentType).toBe("image/jpeg");
  });

  it("makes a small jpeg thumbnail data URL", async () => {
    const png = await sharp({
      create: { width: 2000, height: 1000, channels: 3, background: "#336699" },
    })
      .png()
      .toBuffer();
    const url = await makeThumbnailDataUrl(png);
    expect(url.startsWith("data:image/jpeg;base64,")).toBe(true);
    expect(url.length).toBeLessThan(60_000);
  });
});
