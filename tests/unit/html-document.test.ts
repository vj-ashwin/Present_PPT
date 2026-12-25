import { describe, expect, it } from "vitest";
import { JSDOM } from "jsdom";
import { chunkHtmlDocument } from "@/lib/sources/html-chunker";
import { parseHtmlDocument } from "@/lib/sources/html-document";

const chunk = (document: Document) =>
  chunkHtmlDocument(document, "s", { kind: "url", url: "https://example.com" }, ["T"]);

const PAGES: Record<string, string> = {
  "a full page": "<!doctype html><html lang=en><head><title>Cells</title></head><body><h1>One</h1><p>First &amp; second &#8212; caf&eacute;.</p></body></html>",
  "a page without html, head, or body tags": "<!doctype html><title>Cells</title><meta charset=utf-8><h1>One</h1><p>Text",
  "a page without a body tag": "<html><head><title>Cells</title></head><h1>One</h1><p>Text</p></html>",
  "unclosed paragraphs and list items": "<html><head><title>Cells</title></head><body><h2>A</h2><p>One<p>Two<ul><li>Three<li>Four</ul><h3>B</h3><p>Five</body></html>",
  "paragraphs inside list items": "<body><ul><li><p>Inner</p></li></ul><blockquote>Quote</blockquote><pre>a  b</pre></body>",
  "a fragment": "<h1>One</h1><p>Text</p><table><tr><td><p>Cell</p></td></tr></table>",
  "plain text": "Just some words.",
};

describe("parseHtmlDocument", () => {
  for (const [name, html] of Object.entries(PAGES)) {
    it(`reads ${name} as a browser would`, () => {
      const expected = new JSDOM(html).window.document;
      const actual = parseHtmlDocument(html);
      expect(actual.title).toBe(expected.title);
      expect(chunk(actual)).toEqual(chunk(expected));
    });
  }

  it("does not stall on unpaired surrogates or deep nesting", () => {
    const html = `<body><p>${"\ud800".repeat(200_000)}</p>${"<div>".repeat(20_000)}<p>End</p></body>`;
    const started = performance.now();
    chunk(parseHtmlDocument(html));
    expect(performance.now() - started).toBeLessThan(3_000);
  });
});
