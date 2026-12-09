/**
 * Mermaid writes an SVG with fixed px `width`/`height` attributes based on the
 * diagram's own layout. Those attributes make the diagram overflow or clip in
 * a slide pane. This helper removes them, keeps (or reconstructs) the
 * `viewBox`, and applies a responsive fit style.
 */
export function fitMermaidSvg(svg: string, maxHeight = 290): string {
  const match = svg.match(/<svg\b([^>]*)>/i);
  if (!match) return svg;

  const openingTag = match[0];
  const rawAttributes = match[1] ?? "";
  const width = readAttribute(rawAttributes, "width");
  const height = readAttribute(rawAttributes, "height");
  const viewBox = readAttribute(rawAttributes, "viewBox");

  let attributes = rawAttributes
    .replace(/\s(?:width|height)\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
    .replace(/\sstyle\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
    .replace(/\spreserveAspectRatio\s*=\s*(?:"[^"]*"|'[^']*')/gi, "");

  if (!viewBox) {
    const numericWidth = numericAttribute(width);
    const numericHeight = numericAttribute(height);
    if (numericWidth && numericHeight) {
      attributes += ` viewBox="0 0 ${numericWidth} ${numericHeight}"`;
    }
  }

  attributes += ' preserveAspectRatio="xMidYMid meet"';

  const cap =
    Number.isFinite(maxHeight) && maxHeight > 0 ? Math.round(maxHeight) : 290;
  const style =
    `width:100%;height:100%;max-height:${cap}px;` +
    "object-fit:contain;display:block;margin:0 auto;";

  return svg.replace(
    openingTag,
    `<svg${attributes} style="${style}" aria-hidden="true">`,
  );
}

function readAttribute(attributes: string, name: string): string | null {
  const pattern = new RegExp(
    `\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`,
    "i",
  );
  const match = attributes.match(pattern);
  if (!match) return null;
  return match[1] ?? match[2] ?? null;
}

function numericAttribute(value: string | null): number | null {
  if (!value) return null;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}
