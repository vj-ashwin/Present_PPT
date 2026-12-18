import { describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { randomBytes } from "node:crypto";

vi.mock("server-only", () => ({}));

import { prepareStoredImage } from "@/lib/images/process";

describe("stored image size cap", () => {
  it("shrinks a huge noisy image under the 5 MB cap", async () => {
    const width = 1900;
    const height = 1300;
    const png = await sharp(randomBytes(width * height * 3), {
      raw: { width, height, channels: 3 },
    })
      .png()
      .toBuffer();
    expect(png.byteLength).toBeGreaterThan(5_000_000);

    const stored = await prepareStoredImage(png);
    expect(stored.buffer.byteLength).toBeLessThanOrEqual(5_000_000);
    expect(stored.contentType).toBe("image/jpeg");
  });
});
