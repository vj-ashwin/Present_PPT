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

/**
 * Linear flowcharts read poorly as a thin left-to-right strip inside the tall
 * visual pane: the diagram is scaled down to fit the width and the labels
 * become tiny. Branching charts need the wide pane, but a linear chain is
 * clearer top-down, so flip only linear LR/RL charts to TD.
 */
export function preferReadableFlowchart(code: string): string {
  const direction = code.match(/^(\s*(?:flowchart|graph))\s+(TD|TB|LR|RL|BT)\b/im);
  if (!direction) return code;

  const lines = code.split("\n").filter((line) => line.includes("-->"));
  if (lines.length === 0) return code;

  const sources = new Map<string, number>();
  const targets = new Map<string, number>();

  for (const line of lines) {
    const chain = line
      .split("-->")
      .map((part) => part.trim().match(/^([A-Za-z0-9_]+)/)?.[1])
      .filter((id): id is string => Boolean(id));

    for (let index = 0; index < chain.length - 1; index += 1) {
      sources.set(chain[index], (sources.get(chain[index]) ?? 0) + 1);
      targets.set(chain[index + 1], (targets.get(chain[index + 1]) ?? 0) + 1);
    }
  }

  const branching =
    [...sources.values()].some((count) => count > 1) ||
    [...targets.values()].some((count) => count > 1);

  if (!branching && /\b(?:LR|RL)\b/i.test(direction[0])) {
    return code.replace(
      direction[0],
      direction[0].replace(/\b(?:LR|RL)\b/i, "TD"),
    );
  }

  return code;
}

/**
 * Mermaid mindmaps render as heavy filled circles and dark label boxes, which
 * clashes with the slide theme and scales poorly in the tall visual pane.
 * Convert the common single-level mindmap into a clean hub-and-spoke flowchart.
 * Nested or unusual mindmaps are returned unchanged.
 */
export function mindmapToFlowchart(code: string): string {
  const lines = code.split(/\r?\n/);
  if (lines[0]?.trim().toLowerCase() !== "mindmap") return code;

  const entries = lines
    .slice(1)
    .filter((line) => line.trim() && !line.trim().startsWith("%%"));

  if (entries.length < 2) return code;

  const depths = entries.map((line) => line.match(/^\s*/)?.[0].length ?? 0);
  const rootDepth = Math.min(...depths);
  const childDepth = Math.min(...depths.filter((depth) => depth > rootDepth));

  if (!Number.isFinite(childDepth)) return code;

  const firstLevel = entries.filter((_, index) => depths[index] === childDepth);
  const hasNested = depths.some((depth) => depth > childDepth);
  if (hasNested || firstLevel.length === 0) return code;

  const roots = entries.filter((_, index) => depths[index] === rootDepth);
  if (roots.length !== 1) return code;

  const rootLabel = mindmapLabel(roots[0]);
  if (!rootLabel) return code;

  const childLabels: string[] = [];
  for (const entry of firstLevel) {
    const label = mindmapLabel(entry);
    if (!label) return code;
    childLabels.push(label);
  }

  const output = ['flowchart LR', `  mindRoot["${escapeLabel(rootLabel)}"]`];
  childLabels.forEach((label, index) => {
    output.push(`  mindRoot --- mind${index}["${escapeLabel(label)}"]`);
  });

  return output.join("\n");
}

function mindmapLabel(raw: string): string | null {
  let text = raw.trim();
  if (!text) return null;

  const id = text.match(/^([A-Za-z][A-Za-z0-9_-]*)\s*(?=[\(\[\{])/);
  if (id) text = text.slice(id[0].length).trim();

  const shapes: Array<[string, string]> = [
    ["((", "))"],
    ["{{", "}}"],
    ["[[", "]]"],
    ["[", "]"],
    ["(", ")"],
  ];

  for (const [open, close] of shapes) {
    if (!text.startsWith(open)) continue;
    if (!text.endsWith(close)) return null;
    text = text.slice(open.length, text.length - close.length).trim();
    break;
  }

  text = text.replace(/^["']|["']$/g, "").trim();
  if (!text || /[\[\]{}"]/.test(text)) return null;

  return splitCamelCase(text);
}

function splitCamelCase(text: string): string {
  return text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
}

function escapeLabel(label: string): string {
  return label.replace(/"/g, "'");
}

/**
 * Older stored decks can contain a node named `end`, which Mermaid reserves as
 * the subgraph terminator. Repair those diagrams at render time so existing
 * decks gain a visual without a full regeneration. Subgraph syntax and quoted
 * labels are left untouched.
 */
export function repairReservedNodeIds(code: string): string {
  if (!/\bend\b/.test(code)) return code;

  return code
    .split("\n")
    .map((line) => {
      const trimmed = line.trim();
      if (/^subgraph\b/i.test(trimmed) || trimmed === "end") return line;

      return line
        .split(/("[^"]*")/)
        .map((segment, index) => {
          if (index % 2 === 1) return segment;

          return segment
            .replace(/\bend\b(?=\s*(?:\[|\(|\{|-->|---|-\.->|==>))/g, "finish")
            .replace(/(-->|---|-\.->|==>)(\s*)end\b/g, "$1$2finish");
        })
        .join("");
    })
    .join("\n");
}

/**
 * Prepare a diagram for slide rendering: simplify mindmaps, orient linear
 * charts top-down, repair reserved node IDs, and normalise labels.
 */
export function prepareMermaidCode(code: string): string {
  return normalizeMermaidLabels(
    preferReadableFlowchart(mindmapToFlowchart(repairReservedNodeIds(code))),
  );
}

/**
 * Mermaid wraps long node labels at the wrapping width. Labels such as
 * `Preservation (Chilling/Freezing/MAP)` contain no spaces, so the renderer
 * breaks them mid-word. Add spaces around slashes inside quoted node labels.
 * Mindmap labels are unquoted and often emitted as camelCase, which renders as
 * one long unreadable word; split those into separate words.
 */
export function normalizeMermaidLabels(code: string): string {
  const withSpacedSlashes = code.replace(/"([^"]*)"/g, (match, label: string) => {
    if (!label.includes("/") || label.includes("://")) {
      return match;
    }

    return `"${label.replace(/([A-Za-z0-9])\s*\/\s*([A-Za-z0-9])/g, "$1 / $2")}"`;
  });

  if (!/^\s*mindmap\b/i.test(withSpacedSlashes)) {
    return withSpacedSlashes;
  }

  return withSpacedSlashes
    .split("\n")
    .map((line) => {
      const match = line.match(/^(\s*)(.*)$/);
      if (!match) return line;
      const [, indent, content] = match;
      if (!content || content.startsWith("root")) return line;

      return indent + splitCamelCase(content);
    })
    .join("\n");
}
