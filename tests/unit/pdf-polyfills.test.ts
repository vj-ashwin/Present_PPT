import { afterEach, describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "pdf-lib";
import {
  ensurePdfGlobals,
  resolvePdfWorkerSrc,
} from "@/lib/ingest/pdf-polyfills";
import { PdfAdapter } from "@/lib/sources/pdf.adapter";

const GEOMETRY_GLOBALS = ["DOMMatrix", "ImageData", "Path2D"] as const;

const originalDescriptors = new Map<
  (typeof GEOMETRY_GLOBALS)[number],
  PropertyDescriptor | undefined
>();

function removeGeometryGlobals(): void {
  for (const key of GEOMETRY_GLOBALS) {
    originalDescriptors.set(
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    );
    Reflect.deleteProperty(globalThis, key);
  }
}

function restoreGeometryGlobals(): void {
  for (const key of GEOMETRY_GLOBALS) {
    const descriptor = originalDescriptors.get(key);
    if (descriptor) {
      Object.defineProperty(globalThis, key, descriptor);
    } else {
      Reflect.deleteProperty(globalThis, key);
    }
  }
  originalDescriptors.clear();
}

async function makePdf(pages: string[]): Promise<File> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);

  for (const text of pages) {
    const page = document.addPage([400, 500]);
    page.drawText(text, { x: 40, y: 450, size: 14, font });
  }

  const bytes = await document.save();
  const fileBytes = new Uint8Array(bytes.byteLength);
  fileBytes.set(bytes);
  return new File([fileBytes.buffer], "serverless-sample.pdf", {
    type: "application/pdf",
  });
}

afterEach(() => {
  restoreGeometryGlobals();
});

describe("PDF geometry polyfills", () => {
  it("defines pure-JS DOMMatrix, ImageData, and Path2D stubs when missing", () => {
    removeGeometryGlobals();

    expect(typeof globalThis.DOMMatrix).toBe("undefined");
    expect(typeof globalThis.ImageData).toBe("undefined");
    expect(typeof globalThis.Path2D).toBe("undefined");

    ensurePdfGlobals();

    expect(typeof globalThis.DOMMatrix).toBe("function");
    expect(typeof globalThis.ImageData).toBe("function");
    expect(typeof globalThis.Path2D).toBe("function");

    const matrix = new globalThis.DOMMatrix();
    expect(matrix.isIdentity).toBe(true);
    expect(matrix.translate(10, 20).scale(2).a).toBe(2);
    expect(new globalThis.ImageData(2, 2).data.length).toBe(16);
    expect(new globalThis.Path2D()).toBeInstanceOf(globalThis.Path2D);

    const installedMatrix = globalThis.DOMMatrix;
    ensurePdfGlobals();
    expect(globalThis.DOMMatrix).toBe(installedMatrix);
  });

  it("resolves the pdf.js worker to an absolute file URL", () => {
    const workerSrc = resolvePdfWorkerSrc();

    expect(workerSrc.startsWith("file:///")).toBe(true);
    expect(workerSrc.replaceAll("\\", "/")).toMatch(
      /\/node_modules\/pdfjs-dist\/legacy\/build\/pdf\.worker\.mjs$/,
    );
  });

  it("chunks a PDF when DOMMatrix is initially undefined", async () => {
    removeGeometryGlobals();

    expect(typeof globalThis.DOMMatrix).toBe("undefined");

    const file = await makePdf([
      "Serverless PDF page one",
      "Serverless PDF page two",
    ]);
    const chunks = await new PdfAdapter().ingest({
      type: "pdf",
      file,
      pageOffset: 4,
    });

    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    expect(pdfjs.GlobalWorkerOptions.workerSrc).toBe(resolvePdfWorkerSrc());
    expect(typeof globalThis.DOMMatrix).toBe("function");
    expect(chunks.map((chunk) => chunk.text)).toEqual([
      "Serverless PDF page one",
      "Serverless PDF page two",
    ]);
    expect(chunks.map((chunk) => chunk.location)).toEqual([
      { kind: "page", page: 5 },
      { kind: "page", page: 6 },
    ]);
  });
});
