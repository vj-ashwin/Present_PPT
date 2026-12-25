import { parseHTML } from "linkedom/worker";

const HEAD_TAGS = new Set(["TITLE", "META", "LINK", "BASE", "SCRIPT", "STYLE"]);

/**
 * Parses HTML into a document with a filled head and body.
 *
 * HTML allows pages to leave out the html, head, and body tags. Browsers add
 * them, but linkedom does not, and would then report an empty body.
 */
export function parseHtmlDocument(html: string): Document {
  const { document } = parseHTML(html);
  const root = document.documentElement;
  if (
    root?.tagName === "HTML" &&
    Array.from(root.children).some((child) => child.tagName === "BODY")
  ) {
    return document;
  }

  const inner = html
    .replace(/<!doctype[^>]*>/gi, "")
    .replace(/<\/?(?:html|head|body)(?:\s[^>]*)?>/gi, "");
  const { document: wrapped } = parseHTML(
    `<!doctype html><html><head></head><body>${inner}</body></html>`,
  );
  for (const child of Array.from(wrapped.body.children)) {
    if (!HEAD_TAGS.has(child.tagName)) break;
    wrapped.head.append(child);
  }
  return wrapped;
}
