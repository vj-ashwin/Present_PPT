import { afterEach, describe, it, expect, vi } from "vitest";

const fetchMocks = vi.hoisted(() => ({ publicFetch: vi.fn() }));
vi.mock("@/lib/security/public-fetch", () => fetchMocks);
vi.mock("node:dns/promises", () => ({
  lookup: async () => [{ address: "93.184.216.34" }],
}));
import JSZip from "jszip";
import { PDFDocument, StandardFonts } from "pdf-lib";
import type { NormalizedChunk, SourceAdapter, SourceInput } from "@/lib/sources/types";
import {
  findAdapter,
  getAdapters,
  type AdapterRegistry,
} from "@/lib/sources/registry";
import { ArticleAdapter } from "@/lib/sources/article.adapter";
import { chunkPlainText } from "@/lib/sources/html-chunker";
import { PdfAdapter } from "@/lib/sources/pdf.adapter";
import { PptxAdapter } from "@/lib/sources/pptx.adapter";

const registry: AdapterRegistry = getAdapters();

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Source adapter contract", () => {
  it("creates one adapter for each supported source type", () => {
    expect(Object.keys(registry).sort()).toEqual([
      "article",
      "docx",
      "pdf",
      "pptx",
      "youtube",
    ]);
  });

  it.each<[SourceInput, string]>([
    [{ type: "pdf", file: {} as File }, "PdfAdapter"],
    [{ type: "docx", file: {} as File }, "DocxAdapter"],
    [{ type: "pptx", file: {} as File }, "PptxAdapter"],
    [{ type: "youtube", url: "https://www.youtube.com/watch?v=abcdefghijk" }, "YoutubeAdapter"],
    [{ type: "article", url: "https://example.com/article" }, "ArticleAdapter"],
  ])("routes %# to the matching adapter", (input, expectedName) => {
    const adapter: SourceAdapter = findAdapter(registry, input);
    expect(adapter.constructor.name).toBe(expectedName);
  });

  it("only claims the input type each adapter handles", () => {
    expect(registry.pdf.canHandle({ type: "pdf", file: {} as File })).toBe(true);
    expect(registry.pdf.canHandle({ type: "docx", file: {} as File })).toBe(false);
    expect(
      registry.youtube.canHandle({
        type: "youtube",
        url: "https://www.youtube.com/watch?v=abcdefghijk",
      }),
    ).toBe(true);
    expect(
      registry.article.canHandle({
        type: "youtube",
        url: "https://www.youtube.com/watch?v=abcdefghijk",
      }),
    ).toBe(false);
  });
});

describe("NormalizedChunk locations", () => {
  it("supports page, timestamp, and URL citations", () => {
    const chunks: NormalizedChunk[] = [
      {
        text: "Page text",
        sourceId: "pdf-1",
        location: { kind: "page", page: 12 },
        headingPath: ["Chapter 1"],
      },
      {
        text: "Transcript text",
        sourceId: "youtube-1",
        location: { kind: "timestamp", seconds: 90 },
        headingPath: [],
      },
      {
        text: "Article text",
        sourceId: "article-1",
        location: { kind: "url", url: "https://example.com/article" },
        headingPath: ["Introduction"],
      },
    ];

    expect(chunks.map((chunk) => chunk.location.kind)).toEqual([
      "page",
      "timestamp",
      "url",
    ]);
  });
});

describe("PdfAdapter", () => {
  async function makePdf(pages: string[]): Promise<File> {
    const document = await PDFDocument.create();
    const font = await document.embedFont(StandardFonts.Helvetica);

    for (const text of pages) {
      const page = document.addPage([400, 500]);
      if (text) {
        page.drawText(text, { x: 40, y: 450, size: 14, font });
      }
    }

    const bytes = await document.save();
    const fileBytes = new Uint8Array(bytes.byteLength);
    fileBytes.set(bytes);
    return new File([fileBytes.buffer], "textbook.pdf", {
      type: "application/pdf",
    });
  }

  it("offsets page citations for split parts", async () => {
    const file = await makePdf(["Part page one", "Part page two"]);
    const chunks = await new PdfAdapter().ingest({
      type: "pdf",
      file,
      pageOffset: 24,
    });

    expect(chunks.map((chunk) => chunk.location)).toEqual([
      { kind: "page", page: 25 },
      { kind: "page", page: 26 },
    ]);
  });

  it("returns no chunks for blank pages so a blank part does not fail a book", async () => {
    const file = await makePdf(["", ""]);
    const chunks = await new PdfAdapter().ingest({ type: "pdf", file });

    expect(chunks).toEqual([]);
  });
});

describe("PptxAdapter", () => {
  async function makePptx(slides: string[]): Promise<File> {
    const zip = new JSZip();

    slides.forEach((text, index) => {
      zip.file(
        `ppt/slides/slide${index + 1}.xml`,
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld>
</p:sld>`,
      );
    });

    const buffer = await zip.generateAsync({ type: "nodebuffer" });
    return new File([new Uint8Array(buffer)], "lecture.pptx", {
      type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    });
  }

  it("extracts readable text from each slide with page citations", async () => {
    const file = await makePptx(["First slide text", "Second slide text"]);
    const chunks = await new PptxAdapter().ingest({ type: "pptx", file });

    expect(chunks.map((chunk) => chunk.text)).toEqual([
      "First slide text",
      "Second slide text",
    ]);
    expect(chunks.map((chunk) => chunk.location)).toEqual([
      { kind: "page", page: 1 },
      { kind: "page", page: 2 },
    ]);
  });

  it("rejects a PPTX with no slide text", async () => {
    const file = await makePptx(["   "]);
    await expect(
      new PptxAdapter().ingest({ type: "pptx", file }),
    ).rejects.toThrow("No readable text was found in this PPTX file.");
  });
});

describe("chunkPlainText", () => {
  const location: NormalizedChunk["location"] = { kind: "page", page: 3 };

  it("keeps the citation location and heading path on every chunk", () => {
    const chunks = chunkPlainText(
      "First paragraph.\n\nSecond paragraph.",
      "source-1",
      location,
      ["Unit 1", "Introduction"],
    );

    expect(chunks).toHaveLength(1);
    expect(chunks[0].location).toEqual(location);
    expect(chunks[0].headingPath).toEqual(["Unit 1", "Introduction"]);
  });

  it("splits text at paragraph boundaries when it exceeds the chunk limit", () => {
    const paragraph = `${"word ".repeat(900)}end.`;
    const chunks = chunkPlainText(
      `${paragraph}\n\n${paragraph}`,
      "source-1",
      location,
    );

    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.text.length).toBeLessThanOrEqual(5000);
      expect(chunk.sourceId).toBe("source-1");
    }
  });

  it("returns no chunks for whitespace-only text", () => {
    expect(chunkPlainText("   \n\n  ", "source-1", location)).toEqual([]);
  });

  it("returns a clear error when an article has no readable text", async () => {
    fetchMocks.publicFetch.mockImplementation(
      async () =>
        new Response(
          "<!doctype html><html><head><title>Empty</title></head><body><script>render()</script></body></html>",
          {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
          },
        ),
    );

    await expect(
      new ArticleAdapter().ingest({
        type: "article",
        url: "https://example.com/empty-article",
      }),
    ).rejects.toThrow(/Could not read this article/);
  });
});
