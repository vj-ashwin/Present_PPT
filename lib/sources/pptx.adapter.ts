import type { NormalizedChunk, SourceAdapter, SourceMetadata } from "./types";
import type { SourceInput } from "./types";
import { loadZipWithinLimits } from "./zip-limits";
import { parseStringPromise } from "xml2js";
import { chunkPlainText } from "./html-chunker";

function collectSlideText(node: unknown, output: string[]): void {
  if (Array.isArray(node)) {
    for (const item of node) {
      collectSlideText(item, output);
    }
    return;
  }

  if (!node || typeof node !== "object") {
    return;
  }

  for (const [key, value] of Object.entries(node)) {
    if (key === "a:t" || key.endsWith(":t")) {
      const values = Array.isArray(value) ? value : [value];
      for (const entry of values) {
        if (typeof entry === "string") {
          const text = entry.trim();
          if (text) output.push(text);
        }
      }
      continue;
    }

    collectSlideText(value, output);
  }
}

export class PptxAdapter implements SourceAdapter {
  canHandle(input: SourceInput): boolean {
    return input.type === "pptx";
  }

  async ingest(input: SourceInput): Promise<NormalizedChunk[]> {
    if (input.type !== "pptx") {
      throw new Error("PptxAdapter can only ingest PPTX files.");
    }

    const arrayBuffer = await input.file.arrayBuffer();
    const pageOffset = Math.max(0, input.pageOffset ?? 0);
    const zip = await loadZipWithinLimits(arrayBuffer);
    const slideNames = Object.keys(zip.files)
      .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
      .sort((left, right) => {
        const leftNumber = Number(left.match(/slide(\d+)\.xml$/)?.[1] ?? 0);
        const rightNumber = Number(right.match(/slide(\d+)\.xml$/)?.[1] ?? 0);
        return leftNumber - rightNumber;
      });

    if (slideNames.length === 0) {
      throw new Error("No slides were found in this PPTX file.");
    }

    const chunks: NormalizedChunk[] = [];

    for (const [index, slideName] of slideNames.entries()) {
      const xml = await zip.file(slideName)?.async("string");
      if (!xml) continue;

      const parsed: unknown = await parseStringPromise(xml);
      const textParts: string[] = [];
      collectSlideText(parsed, textParts);
      const text = textParts.join("\n").trim();

      if (text) {
        chunks.push(
          ...chunkPlainText(text, input.file.name, {
            kind: "page",
            // Split uploads carry the original slide index so citations keep
            // pointing at the slide in the full deck, not the local part.
            page: pageOffset + index + 1,
          }),
        );
      }
    }

    if (chunks.length === 0) {
      throw new Error("No readable text was found in this PPTX file.");
    }

    return chunks;
  }

  getMetadata(): SourceMetadata {
    return {
      status: "ready",
      addedAt: Date.now(),
      updatedAt: Date.now(),
    };
  }
}
