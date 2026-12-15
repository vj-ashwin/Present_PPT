import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import JSZip from "jszip";
import { JSDOM } from "jsdom";
import { splitPdfForUpload, splitDocxForUpload, splitPptxForUpload } from "@/lib/sources/client-file-splitter";

let seed = 7;

function nextRandomText(length: number): string {
  const characters =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let text = "";

  for (let index = 0; index < length; index += 1) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    text += characters[seed % characters.length];
  }

  return text;
}

async function makePdf(
  pageCount: number,
  options: { dense?: boolean } = {},
): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);

  for (let index = 0; index < pageCount; index += 1) {
    const page = document.addPage([400 + index, 500 + index]);
    page.drawText(`Page ${index + 1}`, {
      x: 40,
      y: 460,
      size: 14,
      font,
    });

    if (options.dense) {
      for (let line = 0; line < 45; line += 1) {
        page.drawText(nextRandomText(90), {
          x: 20,
          y: 440 - line * 9,
          size: 6,
          font,
        });
      }
    }
  }

  return document.save();
}

async function loadPageWidths(bytes: Uint8Array): Promise<number[]> {
  const document = await PDFDocument.load(bytes);
  return document.getPages().map((page) => page.getSize().width);
}

const WORD_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

async function makeDocxXml(paragraphCount: number, charCount: number): Promise<string> {
  const paragraphs = Array.from(
    { length: paragraphCount },
    (_, index) =>
      `<w:p><w:r><w:t xml:space="preserve">Para ${index + 1}: ${nextRandomText(charCount)}</w:t></w:r></w:p>`,
  ).join("");

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="${WORD_NS}">` +
    `<w:body>${paragraphs}<w:sectPr/></w:body>` +
    `</w:document>`
  );
}

async function makeDocxBytes(paragraphCount: number, charCount: number): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
  zip.file("_rels/.rels", `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  zip.file("word/document.xml", await makeDocxXml(paragraphCount, charCount));
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

async function makePptxXml(slideCount: number): Promise<string> {
  const slides = Array.from(
    { length: slideCount },
    (_, index) =>
      `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:bodyPr/><a:p><a:r><a:t>Slide ${index + 1}: ${nextRandomText(120)}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
  );

  return slides.join("");
}

async function makePptxBytes(slideCount: number): Promise<Uint8Array> {
  const zip = new JSZip();
  const overrides = Array.from(
    { length: slideCount },
    (_, index) =>
      `<Override PartName="/ppt/slides/slide${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`,
  ).join("");
  zip.file("[Content_Types].xml", `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${overrides}</Types>`);

  for (let index = 0; index < slideCount; index += 1) {
    zip.file(
      `ppt/slides/slide${index + 1}.xml`,
      `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:bodyPr/><a:p><a:r><a:t>Slide ${index + 1}: ${nextRandomText(120)}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
    );
  }

  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

describe("splitPdfForUpload", () => {
  it("splits a multi-page PDF into sequential page ranges", async () => {
    const pdf = await makePdf(7);
    const result = await splitPdfForUpload(pdf, {
      maxBytes: 200_000,
      pdfMaxPages: 2,
      splitThresholdBytes: 1,
      pdfSplitThresholdPages: 20,
    });

    expect(result.totalPages).toBe(7);
    expect(result.split).toBe(true);
    expect(result.parts.map((part) => part.pageCount)).toEqual([2, 2, 2, 1]);
    expect(result.parts.map((part) => part.pageOffset)).toEqual([0, 2, 4, 6]);

    for (const part of result.parts) {
      const pageWidths = await loadPageWidths(part.bytes);
      expect(pageWidths).toHaveLength(part.pageCount);
      expect(pageWidths[0]).toBe(400 + part.pageOffset);
    }
  });

  it("caps each part below the byte limit", async () => {
    const pdf = await makePdf(6, { dense: true });
    const maxBytes = 24 * 1024;
    const result = await splitPdfForUpload(pdf, {
      maxBytes,
      pdfMaxPages: 25,
      splitThresholdBytes: 1,
      pdfSplitThresholdPages: 20,
    });

    expect(result.split).toBe(true);
    expect(result.parts.length).toBeGreaterThan(1);

    let expectedOffset = 0;
    for (const part of result.parts) {
      expect(part.bytes.byteLength).toBeLessThanOrEqual(maxBytes);
      expect(part.pageOffset).toBe(expectedOffset);
      expect(part.pageCount).toBeGreaterThan(0);

      const pageWidths = await loadPageWidths(part.bytes);
      expect(pageWidths).toHaveLength(part.pageCount);
      expect(pageWidths[0]).toBe(400 + expectedOffset);
      expectedOffset += part.pageCount;
    }

    expect(expectedOffset).toBe(result.totalPages);
  });

  it("returns a small PDF untouched as one part", async () => {
    const pdf = await makePdf(3);
    const result = await splitPdfForUpload(pdf);

    expect(result.split).toBe(false);
    expect(result.totalPages).toBe(3);
    expect(result.parts).toHaveLength(1);
    expect(result.parts[0].pageOffset).toBe(0);
    expect(result.parts[0].pageCount).toBe(3);
    expect(Buffer.from(result.parts[0].bytes).equals(Buffer.from(pdf))).toBe(
      true,
    );
  });

  it("reports a clear error when a single page cannot fit the byte cap", async () => {
    const pdf = await makePdf(1, { dense: true });

    await expect(
      splitPdfForUpload(pdf, {
        maxBytes: 512,
        pdfMaxPages: 25,
        splitThresholdBytes: 1,
        pdfSplitThresholdPages: 20,
      }),
    ).rejects.toThrow(/larger than/);
  });

  it("rejects empty bytes", async () => {
    await expect(splitPdfForUpload(new Uint8Array())).rejects.toThrow(
      "The PDF file is empty.",
    );
  });
});

describe("splitDocxForUpload", () => {
  let dom: JSDOM | undefined;

  beforeAll(() => {
    dom = new JSDOM("<!doctype html><html><body></body></html>");
    Object.defineProperty(globalThis, "DOMParser", {
      value: dom.window.DOMParser,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "XMLSerializer", {
      value: dom.window.XMLSerializer,
      configurable: true,
      writable: true,
    });
  });

  afterAll(() => {
    delete (globalThis as { DOMParser?: unknown }).DOMParser;
    delete (globalThis as { XMLSerializer?: unknown }).XMLSerializer;
    dom?.window.close();
  });

  it("returns a small DOCX untouched as one part", async () => {
    const bytes = await makeDocxBytes(2, 500);
    const result = await splitDocxForUpload(bytes, {
      splitThresholdBytes: bytes.byteLength + 1,
      docxMaxChars: 20_000,
    });

    expect(result.split).toBe(false);
    expect(result.type).toBe("docx");
    expect(result.parts).toHaveLength(1);
  });

  it("splits a large DOCX by paragraph sections", async () => {
    const bytes = await makeDocxBytes(30, 600);
    const result = await splitDocxForUpload(bytes, {
      splitThresholdBytes: 1,
      docxMaxChars: 9_000,
    });

    expect(result.split).toBe(true);
    expect(result.type).toBe("docx");
    expect(result.parts.length).toBeGreaterThan(1);

    for (const part of result.parts) {
      expect(part.bytes.byteLength).toBeLessThanOrEqual(3.5 * 1024 * 1024);
    }
  });

  it("rejects empty bytes", async () => {
    await expect(splitDocxForUpload(new Uint8Array())).rejects.toThrow(
      "The DOCX file is empty.",
    );
  });
});

describe("splitPptxForUpload", () => {
  it("returns a small PPTX untouched as one part", async () => {
    const bytes = await makePptxBytes(5);
    const result = await splitPptxForUpload(bytes, {
      splitThresholdBytes: bytes.byteLength + 1,
      pptxSplitThresholdSlides: 50,
    });

    expect(result.split).toBe(false);
    expect(result.type).toBe("pptx");
    expect(result.totalPages).toBe(5);
    expect(result.parts).toHaveLength(1);
  });

  it("splits a large PPTX by slide batches", async () => {
    const bytes = await makePptxBytes(50);
    const result = await splitPptxForUpload(bytes, {
      splitThresholdBytes: 1,
      pptxSplitThresholdSlides: 1,
      pptxMaxSlides: 15,
    });

    expect(result.split).toBe(true);
    expect(result.type).toBe("pptx");
    expect(result.parts.length).toBeGreaterThan(1);

    let expectedOffset = 0;
    for (const part of result.parts) {
      expect(part.pageCount).toBeGreaterThan(0);
      expect(part.pageOffset).toBe(expectedOffset);
      expectedOffset += part.pageCount;
    }
    expect(expectedOffset).toBe(50);
  });

  it("rejects empty bytes", async () => {
    await expect(splitPptxForUpload(new Uint8Array())).rejects.toThrow(
      "The PPTX file is empty.",
    );
  });
});
