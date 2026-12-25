import JSZip from "jszip";

export const MAX_ZIP_ENTRIES = 5_000;
export const MAX_UNPACKED_BYTES = 200 * 1024 * 1024;

export class ZipLimitError extends Error {
  constructor() {
    super(
      "This file is too large once unpacked. Save a smaller copy or split it, then upload again.",
    );
    this.name = "ZipLimitError";
  }
}

function measureEntry(file: JSZip.JSZipObject, budget: number): Promise<number> {
  return new Promise((resolve, reject) => {
    let total = 0;
    const stream = file.nodeStream();
    stream.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > budget) {
        stream.pause();
        reject(new ZipLimitError());
      }
    });
    stream.on("end", () => resolve(total));
    stream.on("error", reject);
  });
}

/**
 * Opens an Office file only if its real unpacked size is acceptable. Sizes
 * declared in the archive can be forged, so entries are inflated as a stream
 * and counted without keeping the output in memory.
 */
export async function loadZipWithinLimits(
  data: ArrayBuffer,
  limits: { maxEntries?: number; maxBytes?: number } = {},
): Promise<JSZip> {
  const { maxEntries = MAX_ZIP_ENTRIES, maxBytes = MAX_UNPACKED_BYTES } = limits;
  const zip = await JSZip.loadAsync(data);
  const files = Object.values(zip.files).filter((file) => !file.dir);
  if (files.length > maxEntries) throw new ZipLimitError();

  let used = 0;
  for (const file of files) {
    used += await measureEntry(file, maxBytes - used);
  }
  return zip;
}
