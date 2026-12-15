import type { NormalizedChunk, SourceAdapter, SourceMetadata } from "./types";
import type { SourceInput } from "./types";
import { chunkPlainText } from "./html-chunker";
import {
  configurePdfWorker,
  ensurePdfGlobals,
} from "@/lib/ingest/pdf-polyfills";

export class PdfAdapter implements SourceAdapter {
  canHandle(input: SourceInput): boolean {
    return input.type === "pdf";
  }

  async ingest(input: SourceInput): Promise<NormalizedChunk[]> {
    if (input.type !== "pdf") {
      throw new Error("PdfAdapter can only ingest PDF files.");
    }

    // pdf.js evaluates DOMMatrix at module load; install Node-safe geometry
    // globals and bind the worker to an absolute file URL before loading
    // pdfjs-dist / pdf-parse.
    ensurePdfGlobals();
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    configurePdfWorker(pdfjs);
    const { PDFParse } = await import("pdf-parse");
    const arrayBuffer = await input.file.arrayBuffer();
    const parser = new PDFParse({ data: new Uint8Array(arrayBuffer) });
    const pageOffset = Math.max(0, input.pageOffset ?? 0);

    try {
      const result = await parser.getText({ pageJoiner: "" });
      // A multi-part textbook upload keeps per-page citations correct by
      // shifting the part's local page numbers onto the original book.
      return result.pages.flatMap((page) =>
        chunkPlainText(page.text, input.file.name, {
          kind: "page",
          page: page.num + pageOffset,
        }),
      );
    } finally {
      await parser.destroy();
    }
  }

  getMetadata(): SourceMetadata {
    return {
      status: "ready",
      addedAt: Date.now(),
      updatedAt: Date.now(),
    };
  }
}
