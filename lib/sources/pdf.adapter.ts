import type { NormalizedChunk, SourceAdapter, SourceMetadata } from "./types";
import type { SourceInput } from "./types";
import { chunkPlainText } from "./html-chunker";

export class PdfAdapter implements SourceAdapter {
  canHandle(input: SourceInput): boolean {
    return input.type === "pdf";
  }

  async ingest(input: SourceInput): Promise<NormalizedChunk[]> {
    if (input.type !== "pdf") {
      throw new Error("PdfAdapter can only ingest PDF files.");
    }

    const { PDFParse } = await import("pdf-parse");
    const arrayBuffer = await input.file.arrayBuffer();
    const parser = new PDFParse({ data: new Uint8Array(arrayBuffer) });

    try {
      const result = await parser.getText({ pageJoiner: "" });
      const chunks = result.pages.flatMap((page) =>
        chunkPlainText(page.text, input.file.name, {
          kind: "page",
          page: page.num,
        }),
      );

      if (chunks.length === 0) {
        throw new Error(
          "No extractable text was found in this PDF. Scanned PDFs need OCR, which is not enabled yet.",
        );
      }

      return chunks;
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
