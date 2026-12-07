import type { NormalizedChunk, SourceAdapter, SourceMetadata } from "./types";
import type { SourceInput } from "./types";
import mammoth from "mammoth";
import { JSDOM } from "jsdom";
import { chunkHtmlDocument } from "./html-chunker";

export class DocxAdapter implements SourceAdapter {
  canHandle(input: SourceInput): boolean {
    return input.type === "docx";
  }

  async ingest(input: SourceInput): Promise<NormalizedChunk[]> {
    if (input.type !== "docx") {
      throw new Error("DocxAdapter can only ingest DOCX files.");
    }

    const arrayBuffer = await input.file.arrayBuffer();
    const result = await mammoth.convertToHtml({
      buffer: Buffer.from(arrayBuffer),
    });

    const dom = new JSDOM(`<body>${result.value}</body>`);
    const chunks = chunkHtmlDocument(
      dom.window.document,
      input.file.name,
      { kind: "url", url: `file://${encodeURIComponent(input.file.name)}` },
      [input.file.name],
    );

    if (chunks.length === 0) {
      throw new Error("No readable text was found in this DOCX file.");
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
