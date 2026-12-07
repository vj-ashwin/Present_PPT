import type { NormalizedChunk } from "./types";

const MAX_CHUNK_CHARS = 5000;

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function splitOversized(text: string): string[] {
  if (text.length <= MAX_CHUNK_CHARS) {
    return [text];
  }

  const parts: string[] = [];
  let remaining = text;

  while (remaining.length > MAX_CHUNK_CHARS) {
    const window = remaining.slice(0, MAX_CHUNK_CHARS);
    const breakAt = Math.max(window.lastIndexOf(". "), window.lastIndexOf(" "));
    const cut = breakAt > MAX_CHUNK_CHARS * 0.6 ? breakAt + 1 : MAX_CHUNK_CHARS;
    parts.push(remaining.slice(0, cut).trim());
    remaining = remaining.slice(cut).trim();
  }

  if (remaining) {
    parts.push(remaining);
  }

  return parts;
}

export function chunkPlainText(
  text: string,
  sourceId: string,
  location: NormalizedChunk["location"],
  headingPath: string[] = [],
): NormalizedChunk[] {
  const paragraphs = text
    .split(/\n\s*\n/)
    .map(normalizeWhitespace)
    .filter((paragraph) => paragraph.length > 0);

  const chunks: NormalizedChunk[] = [];
  let buffer: string[] = [];
  let bufferLength = 0;

  const flush = () => {
    if (buffer.length === 0) return;
    chunks.push({
      text: buffer.join("\n\n"),
      sourceId,
      location,
      headingPath: [...headingPath],
    });
    buffer = [];
    bufferLength = 0;
  };

  for (const paragraph of paragraphs) {
    for (const part of splitOversized(paragraph)) {
      if (bufferLength > 0 && bufferLength + part.length > MAX_CHUNK_CHARS) {
        flush();
      }

      buffer.push(part);
      bufferLength += part.length;
    }
  }

  flush();

  if (chunks.length === 0 && text.trim()) {
    chunks.push({
      text: normalizeWhitespace(text),
      sourceId,
      location,
      headingPath: [...headingPath],
    });
  }

  return chunks;
}

/**
 * Chunks article/DOCX HTML at heading boundaries. Paragraphs stay together up
 * to the embedding input limit; page/timestamp/URL citations are preserved.
 */
export function chunkHtmlDocument(
  document: Document,
  sourceId: string,
  location: NormalizedChunk["location"],
  baseHeadingPath: string[] = [],
): NormalizedChunk[] {
  const blocks = Array.from(
    document.querySelectorAll("h1, h2, h3, h4, h5, h6, p, li, blockquote, pre"),
  );

  const headings: string[] = [];
  const chunks: NormalizedChunk[] = [];
  let buffer: string[] = [];
  let bufferLength = 0;

  const currentHeadingPath = () => [
    ...baseHeadingPath,
    ...headings.filter((heading) => heading.length > 0),
  ];

  const flush = () => {
    if (buffer.length === 0) return;
    chunks.push({
      text: buffer.join("\n\n"),
      sourceId,
      location,
      headingPath: currentHeadingPath(),
    });
    buffer = [];
    bufferLength = 0;
  };

  for (const block of blocks) {
    // Avoid emitting the same text once from <li> and again from a nested <p>.
    if (
      block.tagName !== "LI" &&
      block.parentElement?.closest("li") &&
      block.parentElement.closest("li") !== block
    ) {
      continue;
    }

    const text = normalizeWhitespace(block.textContent ?? "");
    if (!text) continue;

    const headingMatch = /^H([1-6])$/.exec(block.tagName);
    if (headingMatch) {
      flush();
      const level = Number(headingMatch[1]);
      headings.length = level - 1;
      headings[level - 1] = text;
      continue;
    }

    for (const part of splitOversized(text)) {
      if (bufferLength > 0 && bufferLength + part.length > MAX_CHUNK_CHARS) {
        flush();
      }

      buffer.push(part);
      bufferLength += part.length;
    }

    if (bufferLength >= MAX_CHUNK_CHARS) {
      flush();
    }
  }

  flush();

  if (chunks.length === 0) {
    const fallback = normalizeWhitespace(document.body?.textContent ?? "");
    if (fallback) {
      return chunkPlainText(fallback, sourceId, location, baseHeadingPath);
    }
  }

  return chunks;
}
