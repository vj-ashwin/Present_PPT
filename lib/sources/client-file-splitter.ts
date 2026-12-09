import { PDFDocument } from "pdf-lib";
import JSZip from "jszip";
import {
  DIRECT_FILE_MAX_BYTES,
  DOCX_PART_MAX_CHARS,
  FILE_PART_MAX_BYTES,
  FILE_SPLIT_THRESHOLD_BYTES,
  PDF_PART_MAX_PAGES,
  PDF_SPLIT_THRESHOLD_PAGES,
  PPTX_PART_MAX_SLIDES,
  PPTX_SPLIT_THRESHOLD_SLIDES,
  SOURCE_MAX_PARTS,
} from "./upload-limits";

export type FileSplitType = "pdf" | "docx" | "pptx";

export interface FileUploadPart {
  /** Re-serialized bytes for one page, slide, or text section range. */
  bytes: Uint8Array;
  /** Zero-based original page (PDF) or slide (PPTX) index; 0 for DOCX. */
  pageOffset: number;
  /** Pages or slides in this part; 0 for DOCX. */
  pageCount: number;
}

export interface FileSplitResult {
  type: FileSplitType;
  /** PDF pages or PPTX slides. DOCX has no page count, so this is 0. */
  totalPages: number;
  parts: FileUploadPart[];
  /** True only when the file was actually divided or repackaged. */
  split: boolean;
}

export interface FileSplitOptions {
  maxBytes?: number;
  splitThresholdBytes?: number;
  pdfMaxPages?: number;
  pdfSplitThresholdPages?: number;
  pptxMaxSlides?: number;
  pptxSplitThresholdSlides?: number;
  docxMaxChars?: number;
}

const WORD_NS =
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const RELATIONSHIPS_NS =
  "http://schemas.openxmlformats.org/package/2006/relationships";
const CONTENT_TYPES_NS =
  "http://schemas.openxmlformats.org/package/2006/content-types";
const OFFICE_DOCUMENT_REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument";
const STYLES_REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles";
const NUMBERING_REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering";

function toBytes(data: ArrayBuffer | Uint8Array): Uint8Array {
  return data instanceof Uint8Array ? data : new Uint8Array(data);
}

function fileExtension(fileName: string): string {
  return fileName.toLowerCase().split(".").pop() ?? "";
}

function splitType(fileName: string): FileSplitType | null {
  const extension = fileExtension(fileName);
  if (extension === "pdf") return "pdf";
  if (extension === "docx") return "docx";
  if (extension === "pptx") return "pptx";
  return null;
}

/**
 * Splits an uploaded teaching file in the browser so each request stays below
 * Vercel's request body and function time limits. PDFs keep original page
 * ranges, PPTX parts keep slide ranges, and DOCX parts keep paragraph order.
 */
export async function splitFileForUpload(
  file: File,
  options: FileSplitOptions = {},
): Promise<FileSplitResult> {
  const type = splitType(file.name);

  if (!type) {
    throw new Error("Only PDF, DOCX, and PPTX files are supported.");
  }

  const data = await file.arrayBuffer();
  if (type === "pdf") return splitPdfForUpload(data, options);
  if (type === "pptx") return splitPptxForUpload(data, options);
  return splitDocxForUpload(data, options);
}

function pageIndices(start: number, count: number): number[] {
  return Array.from({ length: count }, (_, index) => start + index);
}

async function serializePages(
  source: PDFDocument,
  start: number,
  count: number,
): Promise<Uint8Array> {
  const part = await PDFDocument.create({ updateMetadata: false });
  const pages = await part.copyPages(source, pageIndices(start, count));

  for (const page of pages) {
    part.addPage(page);
  }

  return part.save();
}

async function serializeFittingPart(
  source: PDFDocument,
  start: number,
  maxPages: number,
  maxBytes: number,
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const largest = await serializePages(source, start, maxPages);
  if (largest.byteLength <= maxBytes) {
    return { bytes: largest, pageCount: maxPages };
  }

  if (maxPages === 1) {
    throw new Error(
      `Page ${start + 1} is larger than ${Math.floor(maxBytes / 1024)} KB even after splitting. ` +
        "Export that page at a lower resolution, or remove it and try again.",
    );
  }

  let low = 1;
  let high = maxPages - 1;
  let bestBytes: Uint8Array | null = null;
  let bestPageCount = 0;

  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const candidate = await serializePages(source, start, middle);

    if (candidate.byteLength <= maxBytes) {
      bestBytes = candidate;
      bestPageCount = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }

  if (!bestBytes) {
    throw new Error(
      `Page ${start + 1} is larger than ${Math.floor(maxBytes / 1024)} KB even after splitting. ` +
        "Export that page at a lower resolution, or remove it and try again.",
    );
  }

  return { bytes: bestBytes, pageCount: bestPageCount };
}

export async function splitPdfForUpload(
  data: ArrayBuffer | Uint8Array,
  options: FileSplitOptions = {},
): Promise<FileSplitResult> {
  const maxBytes = options.maxBytes ?? FILE_PART_MAX_BYTES;
  const maxPages = options.pdfMaxPages ?? PDF_PART_MAX_PAGES;
  const splitThresholdBytes =
    options.splitThresholdBytes ?? FILE_SPLIT_THRESHOLD_BYTES;
  const splitThresholdPages =
    options.pdfSplitThresholdPages ?? PDF_SPLIT_THRESHOLD_PAGES;

  if (!Number.isInteger(maxBytes) || maxBytes <= 0) {
    throw new Error("The PDF part byte limit must be a positive integer.");
  }
  if (!Number.isInteger(maxPages) || maxPages <= 0) {
    throw new Error("The PDF part page limit must be a positive integer.");
  }

  const bytes = toBytes(data);
  if (bytes.byteLength === 0) {
    throw new Error("The PDF file is empty.");
  }

  let source: PDFDocument;
  try {
    source = await PDFDocument.load(bytes, {
      ignoreEncryption: true,
      updateMetadata: false,
    });
  } catch {
    throw new Error(
      "This PDF could not be read. It may be password-protected or damaged.",
    );
  }

  const totalPages = source.getPageCount();
  if (totalPages === 0) {
    throw new Error("This PDF does not contain any pages.");
  }

  const needsSplit =
    bytes.byteLength > splitThresholdBytes || totalPages > splitThresholdPages;

  if (!needsSplit) {
    return {
      type: "pdf",
      totalPages,
      parts: [{ bytes, pageOffset: 0, pageCount: totalPages }],
      split: false,
    };
  }

  const parts: FileUploadPart[] = [];
  let start = 0;

  while (start < totalPages) {
    if (parts.length >= SOURCE_MAX_PARTS) {
      throw new Error(
        `This PDF needs more than ${SOURCE_MAX_PARTS} parts. Reduce its size or remove pages before uploading.`,
      );
    }

    const maxPartPages = Math.min(maxPages, totalPages - start);
    const part = await serializeFittingPart(
      source,
      start,
      maxPartPages,
      maxBytes,
    );

    parts.push({
      bytes: part.bytes,
      pageOffset: start,
      pageCount: part.pageCount,
    });
    start += part.pageCount;
  }

  return { type: "pdf", totalPages, parts, split: parts.length > 1 };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getJsdom(): any {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("jsdom");
  } catch {
    throw new Error("DOCX splitting requires a browser or jsdom environment.");
  }
}

function getXmlSerializer(): typeof XMLSerializer {
  if (typeof XMLSerializer !== "undefined") return XMLSerializer;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return new (getJsdom().JSDOM)().window
    .XMLSerializer as unknown as typeof XMLSerializer;
}

function parseXml(xml: string, label: string): Document {
  if (typeof DOMParser === "undefined") {
    // Node.js test / server environment: use jsdom for XML parsing.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { JSDOM } = getJsdom() as any;
    const dom = new JSDOM(xml, { contentType: "application/xml" });
    const doc = dom.window.document;
    if (doc.querySelector("parsererror")) {
      throw new Error(`The ${label} XML is invalid and could not be split.`);
    }
    return doc;
  }

  const document = new DOMParser().parseFromString(xml, "application/xml");
  if (document.querySelector("parsererror")) {
    throw new Error(`The ${label} XML is invalid and could not be split.`);
  }
  return document;
}

function findWordBody(document: Document): Element | null {
  const namespaceMatches = document.getElementsByTagNameNS(WORD_NS, "body");
  if (namespaceMatches.length > 0) {
    return namespaceMatches[0] ?? null;
  }

  const qualifiedMatches = document.getElementsByTagName("w:body");
  return qualifiedMatches[0] ?? null;
}

function textLength(element: Element): number {
  return (element.textContent ?? "").replace(/\s+/g, " ").trim().length;
}

/**
 * Images and embedded objects are not needed for text ingestion. Removing
 * them keeps every repacked DOCX part tiny even when the original file is
 * dominated by photographs.
 */
function stripEmbeddedObjects(root: Element): void {
  for (const localName of ["drawing", "pict", "object"]) {
    const nodes = Array.from(root.getElementsByTagNameNS(WORD_NS, localName));
    for (const node of nodes) {
      node.parentNode?.removeChild(node);
    }
  }
}

function groupDocxChildren(
  children: Element[],
  maxChars: number,
): Element[][] {
  const groups: Element[][] = [];
  let current: Element[] = [];
  let currentLength = 0;

  for (const child of children) {
    const length = textLength(child);

    if (current.length > 0 && currentLength + length > maxChars) {
      groups.push(current);
      current = [];
      currentLength = 0;
    }

    current.push(child);
    currentLength += length;
  }

  if (current.length > 0) {
    groups.push(current);
  }

  return groups;
}

function createDocxPartDocument(
  sourceDocument: Document,
  children: Element[],
  sectionProperties: Element | null,
): string {
  const partDocument = sourceDocument.implementation.createDocument(
    WORD_NS,
    "w:document",
    null,
  );
  const body = partDocument.createElementNS(WORD_NS, "w:body");
  partDocument.documentElement.appendChild(body);

  for (const child of children) {
    const clone = partDocument.importNode(child, true);
    stripEmbeddedObjects(clone);
    body.appendChild(clone);
  }

  if (sectionProperties) {
    body.appendChild(partDocument.importNode(sectionProperties, true));
  }

  return new (getXmlSerializer())().serializeToString(partDocument);
}

function docxContentTypes(hasStyles: boolean, hasNumbering: boolean): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="${CONTENT_TYPES_NS}">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    (hasStyles
      ? `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>`
      : "") +
    (hasNumbering
      ? `<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>`
      : "") +
    `</Types>`
  );
}

function docxRootRelationships(): string {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="${RELATIONSHIPS_NS}">` +
    `<Relationship Id="rId1" Type="${OFFICE_DOCUMENT_REL}" Target="word/document.xml"/>` +
    `</Relationships>`
  );
}

function docxDocumentRelationships(
  hasStyles: boolean,
  hasNumbering: boolean,
): string {
  const relationships: string[] = [];
  if (hasStyles) {
    relationships.push(
      `<Relationship Id="rIdStyles" Type="${STYLES_REL}" Target="styles.xml"/>`,
    );
  }
  if (hasNumbering) {
    relationships.push(
      `<Relationship Id="rIdNumbering" Type="${NUMBERING_REL}" Target="numbering.xml"/>`,
    );
  }

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="${RELATIONSHIPS_NS}">${relationships.join("")}</Relationships>`
  );
}

async function packDocxPart(
  documentXml: string,
  stylesXml: string | null,
  numberingXml: string | null,
): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", docxContentTypes(!!stylesXml, !!numberingXml));
  zip.file("_rels/.rels", docxRootRelationships());
  zip.file("word/document.xml", documentXml);

  if (stylesXml) zip.file("word/styles.xml", stylesXml);
  if (numberingXml) zip.file("word/numbering.xml", numberingXml);
  if (stylesXml || numberingXml) {
    zip.file(
      "word/_rels/document.xml.rels",
      docxDocumentRelationships(!!stylesXml, !!numberingXml),
    );
  }

  return zip.generateAsync({
    type: "uint8array",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
}

export async function splitDocxForUpload(
  data: ArrayBuffer | Uint8Array,
  options: FileSplitOptions = {},
): Promise<FileSplitResult> {
  const maxBytes = options.maxBytes ?? FILE_PART_MAX_BYTES;
  const maxChars = options.docxMaxChars ?? DOCX_PART_MAX_CHARS;
  const splitThresholdBytes =
    options.splitThresholdBytes ?? FILE_SPLIT_THRESHOLD_BYTES;
  const bytes = toBytes(data);

  if (bytes.byteLength === 0) {
    throw new Error("The DOCX file is empty.");
  }
  if (!Number.isInteger(maxChars) || maxChars <= 0) {
    throw new Error("The DOCX part character limit must be positive.");
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new Error("This DOCX file could not be read. It may be damaged.");
  }

  const documentFile = zip.file("word/document.xml");
  if (!documentFile) {
    throw new Error("This DOCX file does not contain a readable document body.");
  }

  const documentXml = await documentFile.async("string");
  const document = parseXml(documentXml, "DOCX");
  const body = findWordBody(document);

  if (!body) {
    throw new Error("This DOCX file does not contain a readable document body.");
  }

  const children = Array.from(body.children).filter(
    (child) => child.localName !== "sectPr",
  );
  const sectionProperties =
    Array.from(body.children).find(
      (child) => child.localName === "sectPr",
    ) ?? null;
  const totalChars = children.reduce(
    (total, child) => total + textLength(child),
    0,
  );

  if (totalChars === 0) {
    throw new Error("No readable text was found in this DOCX file.");
  }

  const needsSplit =
    bytes.byteLength > splitThresholdBytes || totalChars > maxChars;

  if (!needsSplit) {
    return {
      type: "docx",
      totalPages: 0,
      parts: [{ bytes, pageOffset: 0, pageCount: 0 }],
      split: false,
    };
  }

  const stylesFile = zip.file("word/styles.xml");
  const numberingFile = zip.file("word/numbering.xml");
  const stylesXml = stylesFile ? await stylesFile.async("string") : null;
  const numberingXml = numberingFile
    ? await numberingFile.async("string")
    : null;

  const groups = groupDocxChildren(children, maxChars);
  const parts: FileUploadPart[] = [];
  const queue = [...groups];

  while (queue.length > 0) {
    const group = queue.shift();
    if (!group) break;

    if (parts.length >= SOURCE_MAX_PARTS) {
      throw new Error(
        `This DOCX needs more than ${SOURCE_MAX_PARTS} parts. Remove sections before uploading.`,
      );
    }

    const documentPart = createDocxPartDocument(
      document,
      group,
      sectionProperties,
    );

    const firstPartBytes = await packDocxPart(documentPart, stylesXml, numberingXml);

    // A very large styles or numbering part can still overflow the request
    // limit. Drop numbering first, then styles, before splitting paragraphs.
    const slimmedBytes = firstPartBytes.byteLength > maxBytes && numberingXml
      ? await packDocxPart(documentPart, stylesXml, null)
      : firstPartBytes;
    const finalBytes = slimmedBytes.byteLength > maxBytes && stylesXml
      ? await packDocxPart(documentPart, null, null)
      : slimmedBytes;

    if (finalBytes.byteLength > maxBytes) {
      if (group.length <= 1) {
        throw new Error(
          "One DOCX section is larger than 3.5 MB even after repacking. Split that section into smaller paragraphs and try again.",
        );
      }

      const middle = Math.ceil(group.length / 2);
      queue.unshift(group.slice(0, middle), group.slice(middle));
      continue;
    }

    parts.push({ bytes: finalBytes, pageOffset: 0, pageCount: 0 });
  }

  return { type: "docx", totalPages: 0, parts, split: true };
}

interface PptxSlideEntry {
  xml: string;
  originalIndex: number;
}

function pptxContentTypes(slideCount: number): string {
  const overrides = Array.from(
    { length: slideCount },
    (_, index) =>
      `<Override PartName="/ppt/slides/slide${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`,
  ).join("");

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="${CONTENT_TYPES_NS}">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    overrides +
    `</Types>`
  );
}

async function packPptxPart(slides: PptxSlideEntry[]): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", pptxContentTypes(slides.length));

  for (const [index, slide] of slides.entries()) {
    // The source adapter reads slide XML directly and orders by file number,
    // so renumbering within a part is enough to preserve reading order.
    zip.file(`ppt/slides/slide${index + 1}.xml`, slide.xml);
  }

  return zip.generateAsync({
    type: "uint8array",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
}

export async function splitPptxForUpload(
  data: ArrayBuffer | Uint8Array,
  options: FileSplitOptions = {},
): Promise<FileSplitResult> {
  const maxBytes = options.maxBytes ?? FILE_PART_MAX_BYTES;
  const maxSlides = options.pptxMaxSlides ?? PPTX_PART_MAX_SLIDES;
  const splitThresholdBytes =
    options.splitThresholdBytes ?? FILE_SPLIT_THRESHOLD_BYTES;
  const splitThresholdSlides =
    options.pptxSplitThresholdSlides ?? PPTX_SPLIT_THRESHOLD_SLIDES;
  const bytes = toBytes(data);

  if (bytes.byteLength === 0) {
    throw new Error("The PPTX file is empty.");
  }
  if (!Number.isInteger(maxSlides) || maxSlides <= 0) {
    throw new Error("The PPTX part slide limit must be positive.");
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new Error("This PPTX file could not be read. It may be damaged.");
  }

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

  const needsSplit =
    bytes.byteLength > splitThresholdBytes ||
    slideNames.length > splitThresholdSlides;

  if (!needsSplit) {
    return {
      type: "pptx",
      totalPages: slideNames.length,
      parts: [
        { bytes, pageOffset: 0, pageCount: slideNames.length },
      ],
      split: false,
    };
  }

  const slides: PptxSlideEntry[] = [];
  for (const [originalIndex, name] of slideNames.entries()) {
    const file = zip.file(name);
    if (!file) continue;
    slides.push({ xml: await file.async("string"), originalIndex });
  }

  if (slides.length !== slideNames.length) {
    throw new Error("Some PPTX slides could not be read.");
  }

  const groups: Array<{ slides: PptxSlideEntry[]; firstIndex: number }> = [];
  let current: PptxSlideEntry[] = [];
  let currentBytes = 0;

  const flush = () => {
    if (current.length === 0) return;
    groups.push({ slides: current, firstIndex: current[0]?.originalIndex ?? 0 });
    current = [];
    currentBytes = 0;
  };

  for (const slide of slides) {
    const slideBytes = new TextEncoder().encode(slide.xml).byteLength;

    if (
      current.length > 0 &&
      (current.length >= maxSlides || currentBytes + slideBytes > maxBytes)
    ) {
      flush();
    }

    current.push(slide);
    currentBytes += slideBytes;
  }
  flush();

  const parts: FileUploadPart[] = [];
  const queue = [...groups];

  while (queue.length > 0) {
    const group = queue.shift();
    if (!group) break;

    if (parts.length >= SOURCE_MAX_PARTS) {
      throw new Error(
        `This PPTX needs more than ${SOURCE_MAX_PARTS} parts. Reduce the deck before uploading.`,
      );
    }

    const partBytes = await packPptxPart(group.slides);

    if (partBytes.byteLength > maxBytes) {
      if (group.slides.length <= 1) {
        throw new Error(
          "One PPTX slide is larger than 3.5 MB even after repacking. Remove heavy media from that slide and try again.",
        );
      }

      const middle = Math.ceil(group.slides.length / 2);
      const firstHalf = group.slides.slice(0, middle);
      const secondHalf = group.slides.slice(middle);
      queue.unshift(
        { slides: firstHalf, firstIndex: firstHalf[0]?.originalIndex ?? group.firstIndex },
        { slides: secondHalf, firstIndex: secondHalf[0]?.originalIndex ?? group.firstIndex },
      );
      continue;
    }

    parts.push({
      bytes: partBytes,
      pageOffset: group.firstIndex,
      pageCount: group.slides.length,
    });
  }

  return { type: "pptx", totalPages: slides.length, parts, split: true };
}

/**
 * True when a single-part result can be posted as the original file without
 * reserialization. Repacked DOCX/PPTX parts must always use the split pipeline.
 */
export function canUploadDirect(
  part: FileUploadPart,
  result: FileSplitResult,
): boolean {
  return !result.split && part.bytes.byteLength <= DIRECT_FILE_MAX_BYTES;
}
