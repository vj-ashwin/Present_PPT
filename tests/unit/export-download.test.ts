import { describe, expect, it } from "vitest";
import { readExportBlob } from "@/lib/api/export-download";

describe("readExportBlob", () => {
  it("reads a body without Content-Length without locking the stream", async () => {
    const response = new Response(new Uint8Array([1, 2, 3, 4]), {
      headers: { "Content-Type": "application/octet-stream" },
    });
    const blob = await readExportBlob(response, () => undefined);
    expect(blob.size).toBe(4);
  });

  it("reports progress when Content-Length is known", async () => {
    const seen: number[] = [];
    const response = new Response(new Uint8Array(1000), {
      headers: { "Content-Length": "1000" },
    });
    const blob = await readExportBlob(response, (percent) => seen.push(percent));
    expect(blob.size).toBe(1000);
    expect(seen.at(-1)).toBe(100);
  });
});
