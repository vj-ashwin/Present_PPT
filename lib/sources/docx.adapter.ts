import type { NormalizedChunk, SourceAdapter, SourceMetadata } from "./types";
import type { SourceInput } from "./types";
import mammoth from "mammoth";
import { chunkHtmlDocument } from "./html-chunker";

/**
 * jsdom is imported only when a DOCX is actually ingested so the adapter
 * registry can be loaded by list routes without pulling in a DOM parser.
 */
async function loadJsdom(): Promise<typeof import("jsdom").JSDOM> {
  try {
    const { JSDOM } = await import("jsdom");
    return JSDOM;
  } catch (error) {
    console.error("DOCX parsing library failed to load:", error);
    throw new Error(
      "Could not read this DOCX file because the document parser is unavailable.",
    );
  }
}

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

    const JSDOM = await loadJsdom();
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
