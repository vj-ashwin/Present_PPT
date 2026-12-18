import { beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({ safeFetchImage: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/security/safe-fetch", () => {
  class RemoteImageError extends Error {
    retryable: boolean;
    constructor(message: string, retryable = false) {
      super(message);
      this.retryable = retryable;
    }
  }
  return { RemoteImageError, safeFetchImage: hoisted.safeFetchImage };
});

import { fetchRemoteImage } from "@/lib/images/remote-fetch";
import { RemoteImageError } from "@/lib/security/safe-fetch";

describe("fetchRemoteImage", () => {
  beforeEach(() => hoisted.safeFetchImage.mockReset());

  it("falls through header profiles when a host answers 400", async () => {
    hoisted.safeFetchImage
      .mockRejectedValueOnce(new RemoteImageError("status 400"))
      .mockResolvedValueOnce({ bytes: Buffer.from("ok"), contentType: "image/png", finalUrl: "x" });
    const bytes = await fetchRemoteImage("https://img.example/a.jpg");
    expect(bytes.toString()).toBe("ok");
    expect(hoisted.safeFetchImage).toHaveBeenCalledTimes(2);
    const second = hoisted.safeFetchImage.mock.calls[1][1];
    expect(second.headers.Referer).toBeUndefined();
  });

  it("throws the last error when every profile is refused", async () => {
    for (let i = 0; i < 4; i += 1) {
      hoisted.safeFetchImage.mockRejectedValueOnce(new RemoteImageError("status 400"));
    }
    const error = await fetchRemoteImage("https://img2.example/a.jpg").catch((e: unknown) => e);
    expect((error as Error).message).toBe("status 400");
    expect(hoisted.safeFetchImage.mock.calls.length).toBe(4);
  });
});
