import PptxGenJS from "pptxgenjs";
import { columnItems, unusedColumnBullets } from "@/lib/slides/boxes";
import type { SlideDeck, Citation } from "@/lib/validation/slide-schema";
import type { SlideTheme } from "@/lib/validation/theme-schema";
import {
  resolveSlideVisual,
  type SlideVisual,
} from "@/lib/visuals/resolve-slide-visual";
import {
  CONTENT_WIDTH_IN,
  CONTENT_ZONE_BOTTOM,
  CONTENT_ZONE_Y,
  FOOTER_Y,
  HEADER,
  MARGIN_IN,
  SLIDE_HEIGHT_IN,
  SLIDE_WIDTH_IN,
} from "@/lib/design/slide-geometry";

type DeckSlide = SlideDeck["slides"][number];

export interface ExportOptions {
  deck: SlideDeck;
  theme: SlideTheme;
  mermaidPngDataUrls?: Record<string, string>;
  slideImages?: Record<
    string,
    { base64: string; contentType: string; width: number; height: number }
  >;
  /** Source display names, so speaker-note citations read as titles. */
  sourceTitles?: Record<string, string>;
  institutionName?: string | null;
  institutionLogoDataUrl?: string | null;
}

type MasterKind = "content" | "cover" | "coverWide" | "free";
type Borders = [PptxGenJS.BorderProps, PptxGenJS.BorderProps, PptxGenJS.BorderProps, PptxGenJS.BorderProps];

const MIN_BODY_PT = 14;
const COVER_TEXT_SHARE = 0.55;
const MAX_COVER_CARDS = 4;
const COVER_LIST_Y = 4.85;
const COVER_LIST_H = 1.9;

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace("#", "");
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function rgbToPptxColor({ r, g, b }: { r: number; g: number; b: number }): string {
  return `${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`.toUpperCase();
}

/** PowerPoint rejects `#` inside `srgbClr`, so every colour goes through here. */
function pptxColor(hex: string): string {
  return rgbToPptxColor(hexToRgb(hex));
}

function mixHex(first: string, second: string, weight: number): string {
  const a = hexToRgb(first);
  const b = hexToRgb(second);
  return rgbToPptxColor({
    r: Math.round(a.r + (b.r - a.r) * weight),
    g: Math.round(a.g + (b.g - a.g) * weight),
    b: Math.round(a.b + (b.b - a.b) * weight),
  });
}

function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const [lr, lg, lb] = [r, g, b].map((channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
  }) as [number, number, number];
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

/** PowerPoint takes one family per `fontFace`; a CSS stack becomes its first name. */
function splitFontStack(stack: string): { name: string; fallback: string } {
  const parts = stack.split(",").map((s) => s.trim().replace(/^["']|["']$/g, ""));
  return { name: parts[0] || "Arial", fallback: parts.slice(1).join(", ") };
}

function formatCitation(citation: Citation, sourceTitles: Record<string, string>): string {
  const loc = citation.location;
  let locStr = "";
  if (loc.kind === "page") locStr = `p. ${loc.page}`;
  else if (loc.kind === "timestamp") locStr = `${loc.seconds}s`;
  else if (loc.kind === "url") locStr = loc.url;
  const title = sourceTitles[citation.sourceId]?.trim() || "Source";
  const heading = citation.headingPath.length > 0 ? ` — ${citation.headingPath.join(" > ")}` : "";
  return `${title}, ${locStr}${heading}`;
}

function formatAllCitations(citations: Citation[], sourceTitles: Record<string, string>): string {
  if (citations.length === 0) return "";
  return "Sources:\n" + citations.map((c, i) => `${i + 1}. ${formatCitation(c, sourceTitles)}`).join("\n");
}

/**
 * Reads width/height from a PNG data URL. Mermaid diagrams are rendered at
 * their natural aspect ratio; the export needs those dimensions to place them
 * inside the visual pane without stretching the text.
 */
function pngDimensionsFromDataUrl(
  dataUrl: string,
): { width: number; height: number } | null {
  const base64 = dataUrl.split(",")[1];
  if (!base64) return null;

  const header = Buffer.from(base64.slice(0, 40), "base64");
  if (header.length < 24) return null;
  if (header.toString("ascii", 12, 16) !== "IHDR") return null;

  const width = header.readUInt32BE(16);
  const height = header.readUInt32BE(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

// PowerPoint only applies shrink-on-overflow after the text is edited, so the
// size is estimated here to keep long text inside its box on open.
function fitFontSize(
  items: string[],
  widthIn: number,
  heightIn: number,
  start: number,
  min = MIN_BODY_PT,
): number {
  for (let size = start; size > min; size -= 1) {
    const charsPerLine = Math.max(8, Math.floor((widthIn * 72) / (size * 0.52)));
    const lines = items.reduce((total, item) => total + Math.max(1, Math.ceil(item.length / charsPerLine)), 0);
    const needed = lines * ((size * 1.2 * 1.15) / 72) + items.length * (8 / 72);
    if (needed <= heightIn) return size;
  }
  return Math.min(start, min);
}

function fitTitleSize(text: string, widthIn: number, heightIn: number, start: number, min = 20): number {
  for (let size = start; size > min; size -= 1) {
    const charsPerLine = Math.max(8, Math.floor((widthIn * 72) / (size * 0.58)));
    const lines = Math.max(1, Math.ceil(text.length / charsPerLine));
    if (lines * ((size * 1.15) / 72) <= heightIn) return size;
  }
  return Math.min(start, min);
}

interface TablePlan {
  fontSize: number;
  headerHeight: number;
  chunks: Array<{ rows: string[][]; heights: number[] }>;
}

const TABLE_HEADER_H = 0.5;
const TABLE_MIN_ROW_H = 0.42;

function estimateRowHeight(cells: string[], colW: number[], fontSize: number): number {
  const lines = cells.reduce((max, cell, index) => {
    const charsPerLine = Math.max(6, Math.floor(((colW[index] ?? 2) - 0.3) * 72 / (fontSize * 0.52)));
    return Math.max(max, Math.max(1, Math.ceil(cell.length / charsPerLine)));
  }, 1);
  return Math.max(TABLE_MIN_ROW_H, (lines * fontSize * 1.2) / 72 + 0.2);
}

/**
 * Sizes table rows from their text and splits rows across continuation
 * slides when they cannot fit, instead of letting the table run past the footer.
 */
function planTable(rows: string[][], colW: number[], availableH: number): TablePlan {
  const bodyH = availableH - TABLE_HEADER_H;
  for (const fontSize of [14, 12]) {
    const heights = rows.map((row) => estimateRowHeight(row, colW, fontSize));
    const total = heights.reduce((sum, h) => sum + h, 0);
    if (total <= bodyH || fontSize === 12) {
      if (total <= bodyH) {
        const target = Math.min(0.8, bodyH / Math.max(rows.length, 1));
        return {
          fontSize,
          headerHeight: TABLE_HEADER_H,
          chunks: [{ rows, heights: heights.map((h) => Math.max(h, target)) }],
        };
      }
      const chunks: TablePlan["chunks"] = [];
      let current: TablePlan["chunks"][number] = { rows: [], heights: [] };
      let used = 0;
      rows.forEach((row, index) => {
        if (current.rows.length > 0 && used + heights[index] > bodyH) {
          chunks.push(current);
          current = { rows: [], heights: [] };
          used = 0;
        }
        current.rows.push(row);
        current.heights.push(heights[index]);
        used += heights[index];
      });
      if (current.rows.length > 0) chunks.push(current);
      return { fontSize, headerHeight: TABLE_HEADER_H, chunks };
    }
  }
  return { fontSize: 12, headerHeight: TABLE_HEADER_H, chunks: [{ rows, heights: rows.map(() => TABLE_MIN_ROW_H) }] };
}

/**
 * Bullets the layout has no room for. They go to the speaker notes, so no text
 * is lost in the exported file.
 */
function undrawnBullets(slide: DeckSlide): string[] {
  if (slide.boxes?.length) {
    if (slide.boxes.some((box) => box.kind === "body")) return [];
    // A deleted column keeps its text in the notes, so nothing is lost silently.
    const { left, right } = columnItems(slide);
    const has = (kind: string) => slide.boxes?.some((box) => box.kind === kind);
    return slide.layout === "TwoColumn"
      ? [...unusedColumnBullets(slide), ...(has("left") ? [] : left), ...(has("right") ? [] : right)]
      : slide.bullets;
  }
  if (slide.layout === "ComparisonTable" && slide.table) {
    const rowCount = slide.table.rows?.length ?? 0;
    return rowCount < 4 ? slide.bullets.slice(1) : slide.bullets;
  }
  if (slide.layout === "TwoColumn") {
    return unusedColumnBullets(slide);
  }
  return [];
}

interface RenderUnit {
  slide: DeckSlide;
  tableRows?: string[][];
  tableHeights?: number[];
  tableFontSize?: number;
  continued: boolean;
  last: boolean;
}

export async function buildPptxBuffer(options: ExportOptions): Promise<Buffer> {
  const {
    deck,
    theme,
    mermaidPngDataUrls = {},
    slideImages = {},
    sourceTitles = {},
    institutionName = null,
    institutionLogoDataUrl = null,
  } = options;

  const pres = new PptxGenJS();
  pres.layout = "LAYOUT_WIDE";
  pres.title = deck.title;

  const headingFont = splitFontStack(theme.headingFont);
  const bodyFont = splitFontStack(theme.bodyFont);

  const bgColor = pptxColor(theme.background);
  const primaryColor = pptxColor(theme.primary);
  const accentColor = pptxColor(theme.accent);
  const textColor = pptxColor(theme.text);
  const mutedColor = pptxColor(theme.muted);
  const surfaceColor = pptxColor(theme.surface);
  const surfaceBorderColor = mixHex(theme.surface, theme.text, 0.25);
  const whiteColor = "FFFFFF";
  const onPrimary = relativeLuminance(theme.primary) > 0.45 ? textColor : whiteColor;
  const onAccent = relativeLuminance(theme.accent) > 0.45 ? textColor : whiteColor;
  const tableStripeColor = mixHex(theme.background, theme.surface, 0.5);

  const sideInset = theme.headerStyle === "side" ? 0.12 : 0;
  const defaultContentX = MARGIN_IN + sideInset;
  const defaultContentW = CONTENT_WIDTH_IN - sideInset;

  // ========================================================================
  // SLIDE MASTERS (one set per theme: background, header furniture, title
  // placeholder and slide number)
  // ========================================================================
  const definedMasters = new Set<string>();

  function masterName(kind: MasterKind): string {
    const name = `${theme.id}-${kind}`;
    if (definedMasters.has(name)) return name;
    definedMasters.add(name);

    const objects: PptxGenJS.SlideMasterProps["objects"] = [];
    if (theme.headerStyle === "bar") {
      objects.push(
        { rect: { x: 0, y: 0, w: SLIDE_WIDTH_IN, h: HEADER.barHeight, fill: { color: primaryColor } } },
        { rect: { x: 0, y: HEADER.barHeight, w: SLIDE_WIDTH_IN, h: HEADER.accentHeight, fill: { color: accentColor } } },
      );
    } else if (theme.headerStyle === "side") {
      objects.push({ rect: { x: 0, y: 0, w: HEADER.sideWidth, h: SLIDE_HEIGHT_IN, fill: { color: primaryColor } } });
    } else if (kind === "content") {
      objects.push({
        rect: {
          x: defaultContentX,
          y: HEADER.ruleY,
          w: defaultContentW * HEADER.ruleWidthShare,
          h: HEADER.ruleHeight,
          fill: { color: accentColor },
        },
      });
    }

    if (kind !== "free") {
      const isCover = kind === "cover" || kind === "coverWide";
      const textW = kind === "cover" ? defaultContentW * COVER_TEXT_SHARE : defaultContentW;
      objects.push({
        placeholder: {
          options: isCover
            ? { name: "title", type: "title", x: defaultContentX, y: 1.3, w: textW, h: 1.6, fontFace: headingFont.name, fontSize: 40, bold: true, color: primaryColor, align: "center", valign: "bottom" }
            : { name: "title", type: "title", x: defaultContentX, y: HEADER.titleY, w: defaultContentW, h: HEADER.titleHeight, fontFace: headingFont.name, fontSize: 28, bold: true, color: primaryColor, align: "left", valign: "bottom" },
          text: "",
        },
      });
    }

    pres.defineSlideMaster({
      title: name,
      background: { color: bgColor },
      objects,
      ...(kind === "cover" || kind === "coverWide"
        ? {}
        : {
            slideNumber: {
              x: MARGIN_IN,
              y: FOOTER_Y,
              w: CONTENT_WIDTH_IN,
              h: 0.3,
              fontFace: bodyFont.name,
              fontSize: 11,
              color: mutedColor,
              align: "right",
            },
          }),
    });
    return name;
  }

  // ========================================================================
  // HELPER FUNCTIONS
  // ========================================================================

  function addFooter(slide: PptxGenJS.Slide): void {
    if (institutionName) {
      slide.addText(institutionName, { x: MARGIN_IN, y: FOOTER_Y, w: CONTENT_WIDTH_IN * 0.5, h: 0.3, fontSize: 11, color: mutedColor, fontFace: bodyFont.name, align: "left" });
    }
  }

  function addInstitutionLogo(slide: PptxGenJS.Slide): void {
    if (institutionLogoDataUrl) {
      slide.addImage({ data: institutionLogoDataUrl, x: SLIDE_WIDTH_IN - 1.2, y: 0.15, w: 1.0, h: 0.4, sizing: { type: "contain", w: 1.0, h: 0.4 } });
    }
  }

  function setTitle(slide: PptxGenJS.Slide, text: string, size: number, usePlaceholder: boolean, box: { x: number; y: number; w: number; h: number }, align: "left" | "center" = "left", valign: "bottom" | "middle" = "bottom"): void {
    const fontSize = fitTitleSize(text, box.w - 0.2, box.h, size);
    const run = [{ text, options: { fontSize, bold: true, color: primaryColor, fontFace: headingFont.name } }];
    if (usePlaceholder) {
      slide.addText(run, { placeholder: "title" });
    } else {
      slide.addText(run, { ...box, align, valign, fit: "shrink" });
    }
  }

  function renderCallout(slide: PptxGenJS.Slide, x: number, y: number, w: number, h: number, title: string, body: string): void {
    slide.addShape(pres.ShapeType.rect, { x, y, w, h, fill: { color: surfaceColor }, line: { color: accentColor, width: 1.0 } });
    slide.addText(title, { x: x + 0.2, y: y + 0.15, w: w - 0.4, h: 0.4, fontSize: 16, bold: true, color: primaryColor, fontFace: headingFont.name, align: "left" });
    const bodySize = fitFontSize([body], w - 0.4, h - 0.65, 15);
    slide.addText(body, { x: x + 0.2, y: y + 0.5, w: w - 0.4, h: h - 0.65, fontSize: bodySize, color: textColor, fontFace: bodyFont.name, align: "left", valign: "top", lineSpacingMultiple: 1.25, paraSpaceAfter: 10 });
  }

  /** Fits an image inside the box without stretching and centres it. */
  function addContainedImage(slide: PptxGenJS.Slide, data: string, dimensions: { width: number; height: number }, x: number, y: number, w: number, h: number, altText: string, framed = false): void {
    const scale = Math.min(w / dimensions.width, h / dimensions.height);
    const drawW = dimensions.width * scale;
    const drawH = dimensions.height * scale;
    const drawX = x + (w - drawW) / 2;
    const drawY = y + (h - drawH) / 2;
    if (framed) {
      slide.addShape(pres.ShapeType.rect, { x: drawX - 0.04, y: drawY - 0.04, w: drawW + 0.08, h: drawH + 0.08, fill: { color: surfaceColor }, line: { color: surfaceBorderColor, width: 0.75 } });
    }
    slide.addImage({ data, x: drawX, y: drawY, w: drawW, h: drawH, altText });
  }

  /**
   * Places a PNG inside a box while preserving its aspect ratio. PptxGenJS's
   * `sizing: contain` keeps the frame at the full box size, which visibly
   * stretches tall Mermaid flowcharts; sizing the frame itself avoids that.
   */
  function addPngContained(slide: PptxGenJS.Slide, data: string, x: number, y: number, w: number, h: number, altText = ""): void {
    const dimensions = pngDimensionsFromDataUrl(data);
    if (!dimensions) {
      slide.addImage({ data, x, y, w, h, altText });
      return;
    }
    addContainedImage(slide, data, dimensions, x, y, w, h, altText);
  }

  function resolveForExport(slide: DeckSlide): SlideVisual {
    const mermaidPng = mermaidPngDataUrls[slide.id];
    const visual = resolveSlideVisual(slide, { diagramAvailable: Boolean(mermaidPng) });
    if (visual.kind === "image" && !slideImages[slide.id]) {
      // The picked image could not be loaded. Fall back to the diagram when
      // there is one; otherwise lay the text out at full width. The failure is
      // reported through the export warnings, never printed on the slide.
      const diagram = mermaidPng ? resolveSlideVisual({ ...slide, visualPreference: "diagram" }) : null;
      if (diagram?.kind === "diagram") return diagram;
      return { kind: "none", source: null, alt: "" };
    }
    return visual;
  }

  const visualCache = new Map<string, SlideVisual>();
  function visualFor(slide: DeckSlide): SlideVisual {
    const cached = visualCache.get(slide.id);
    if (cached) return cached;
    const visual = resolveForExport(slide);
    visualCache.set(slide.id, visual);
    return visual;
  }

  function attributionFor(slide: DeckSlide): string {
    const stored = slide.storedImage;
    const remote = slide.image;
    const attribution = (stored ? stored.attribution : remote?.attribution)?.trim();
    const license = (stored ? stored.license : remote?.license)?.trim();
    const line = [attribution, license].filter(Boolean).join(" · ");
    return line.length > 140 ? `${line.slice(0, 137)}...` : line;
  }

  function placeVisual(slide: DeckSlide, pptxSlide: PptxGenJS.Slide, x: number, y: number, w: number, h: number): void {
    const visual = visualFor(slide);

    if (visual.kind === "diagram") {
      const png = mermaidPngDataUrls[slide.id];
      if (png) addPngContained(pptxSlide, png, x, y, w, h, visual.alt);
      return;
    }

    const loaded = slideImages[slide.id];
    if (visual.kind === "image" && loaded) {
      const credit = attributionFor(slide);
      const creditH = credit ? 0.3 : 0;
      addContainedImage(
        pptxSlide,
        `data:${loaded.contentType};base64,${loaded.base64}`,
        { width: loaded.width, height: loaded.height },
        x, y, w, h - creditH,
        visual.alt,
        true,
      );
      if (credit) {
        pptxSlide.addText(credit, { x, y: y + h - creditH + 0.03, w, h: creditH - 0.03, fontSize: 10, color: mutedColor, fontFace: bodyFont.name, align: "left", valign: "top", fit: "shrink" });
      }
    }
  }

  function slideHasVisual(slide: DeckSlide): boolean {
    return visualFor(slide).kind !== "none";
  }

  function getBulletFontSize(bulletCount: number): number {
    if (bulletCount <= 4) return 20;
    if (bulletCount <= 7) return 18;
    return 16;
  }

  function renderBulletCard(slide: PptxGenJS.Slide, x: number, y: number, w: number, h: number, bullets: string[], options?: { fontSize?: number; minFontSize?: number }): void {
    const fontSize = fitFontSize(bullets, w - 0.3 - 0.25, h - 0.24, options?.fontSize ?? getBulletFontSize(bullets.length), options?.minFontSize);

    slide.addShape(pres.ShapeType.rect, { x, y, w, h, fill: { color: surfaceColor }, line: { color: surfaceBorderColor, width: 0.75 } });
    slide.addShape(pres.ShapeType.rect, { x, y, w: 0.12, h, fill: { color: accentColor } });

    // One text frame lets PowerPoint flow wrapped lines instead of stacking
    // fixed-height boxes that overlap when a bullet runs onto a second line.
    const paragraphs = bullets.map((bullet, index) => ({
      text: bullet,
      options: {
        bullet: { characterCode: "2022", indent: 14 },
        breakLine: index < bullets.length - 1,
      },
    }));

    slide.addText(paragraphs, {
      x: x + 0.18,
      y: y + 0.12,
      w: w - 0.3,
      h: h - 0.24,
      fontSize,
      color: textColor,
      fontFace: bodyFont.name,
      align: "left",
      valign: "middle",
      lineSpacingMultiple: 1.15,
      paraSpaceAfter: 8,
      margin: 0,
      fit: "shrink",
    });
  }

  /**
   * Uses the full content width when a slide has no usable visual. A short
   * list fits one comfortable card whose height follows the estimated line
   * count; longer lists fall back to two balanced columns.
   */
  function renderBulletColumns(slide: PptxGenJS.Slide, x: number, y: number, w: number, h: number, bullets: string[]): void {
    if (bullets.length === 0) return;

    if (bullets.length <= 5) {
      const fontSize = getBulletFontSize(bullets.length);
      const charsPerLine = Math.max(40, Math.floor(((w - 0.5) * 120) / fontSize));
      const lines = bullets.reduce((total, bullet) => total + Math.max(1, Math.ceil(bullet.length / charsPerLine)), 0);
      const textHeight = lines * ((fontSize * 1.18) / 72) + bullets.length * (8 / 72);
      const cardHeight = Math.min(h, Math.max(2.3, 0.24 + textHeight));
      renderBulletCard(slide, x, y + (h - cardHeight) / 2, w, cardHeight, bullets, { fontSize });
      return;
    }

    const mid = Math.ceil(bullets.length / 2);
    const colW = (w - 0.3) / 2;
    renderBulletCard(slide, x, y, colW, h, bullets.slice(0, mid));
    renderBulletCard(slide, x + colW + 0.3, y, colW, h, bullets.slice(mid));
  }

  function renderEquation(slide: PptxGenJS.Slide, equation: string, x: number, y: number, w: number, h: number): void {
    const size = fitFontSize([equation], w - 0.2, h, 18, 12);
    slide.addText(equation, { x, y, w, h, fontSize: size, bold: true, color: primaryColor, fontFace: "Consolas", align: "center", valign: "middle" });
  }

  function cellBorder(color: string, pt: number): Borders {
    const side: PptxGenJS.BorderProps = { type: "solid", color, pt };
    return [side, side, side, side];
  }

  function tableRowsFor(headers: string[], rows: string[][], fontSize: number, headerFontSize: number, cellMargin?: [number, number, number, number]): PptxGenJS.TableRow[] {
    const headRow = headers.map((h) => ({
      text: h,
      options: { fontSize: headerFontSize, bold: true, color: onPrimary, fill: { color: primaryColor }, fontFace: headingFont.name, align: "center" as const, valign: "middle" as const, border: cellBorder(primaryColor, 1), ...(cellMargin ? { margin: cellMargin } : {}) },
    }));
    const bodyRows = rows.map((row, ri) =>
      headers.map((_, ci) => ({
        text: row[ci] ?? "",
        options: { fontSize, color: textColor, fontFace: bodyFont.name, align: "left" as const, valign: "middle" as const, border: cellBorder(surfaceBorderColor, 0.75), fill: { color: ri % 2 === 1 ? surfaceColor : tableStripeColor }, ...(cellMargin ? { margin: cellMargin } : {}) },
      })),
    );
    return [headRow, ...bodyRows];
  }

  function comparisonColumns(columnCount: number, width: number): number[] {
    const weights = columnCount === 2 ? [3.6, 8.43] : columnCount === 3 ? [2.8, 5.43, 3.8] : Array(columnCount).fill(12 / columnCount);
    const total = weights.reduce((a, b) => a + b, 0);
    return weights.map((w) => (w / total) * width);
  }

  // ========================================================================
  // RENDER UNITS: a comparison table that cannot fit continues on a new slide
  // ========================================================================
  function subtitleOffset(slide: DeckSlide, isCover: boolean, customBoxes: boolean): number {
    return slide.subtitle && !isCover && !customBoxes ? 0.6 : 0;
  }

  const units: RenderUnit[] = [];
  for (const slide of deck.slides) {
    const customBoxes = Boolean(slide.boxes && slide.boxes.length > 0);
    if (slide.layout === "ComparisonTable" && slide.table && !customBoxes) {
      const { headers, rows = [] } = slide.table;
      const startY = CONTENT_ZONE_Y + subtitleOffset(slide, false, false);
      const colW = comparisonColumns(headers.length, defaultContentW);
      const withTakeaway = rows.length < 4 && slide.bullets.length > 0;
      const available = CONTENT_ZONE_BOTTOM - startY - (withTakeaway ? 1.45 : 0.1);
      const plan = planTable(rows, colW, available);
      plan.chunks.forEach((chunk, index) => {
        units.push({
          slide: index === 0 ? slide : { ...slide, title: `${slide.title} (cont.)`, subtitle: undefined },
          tableRows: chunk.rows,
          tableHeights: chunk.heights,
          tableFontSize: plan.fontSize,
          continued: index > 0,
          last: index === plan.chunks.length - 1,
        });
      });
      continue;
    }
    units.push({ slide, continued: false, last: true });
  }

  // ========================================================================
  // MAIN SLIDE RENDERING LOOP
  // ========================================================================
  for (const unit of units) {
    const { slide } = unit;
    const isCover = slide.layout === "Title";
    // Slides edited on the free-form canvas place every element themselves.
    const customBoxes = slide.boxes && slide.boxes.length > 0 ? slide.boxes : null;
    const coverHasVisual = isCover && !customBoxes && slideHasVisual(slide);

    const kind: MasterKind = customBoxes
      ? "free"
      : isCover
        ? coverHasVisual ? "cover" : "coverWide"
        : "content";
    const pptxSlide = pres.addSlide({ masterName: masterName(kind) });

    addInstitutionLogo(pptxSlide);

    const contentX = defaultContentX;
    const contentW = defaultContentW;

    if (!isCover || customBoxes) {
      pptxSlide.addText(deck.title, { x: contentX, y: HEADER.breadcrumbY, w: contentW, h: HEADER.breadcrumbHeight, fontSize: 11, color: mutedColor, fontFace: bodyFont.name, align: "left" });
    }
    if (!customBoxes && !isCover) {
      setTitle(pptxSlide, slide.title, 28, true, { x: contentX, y: HEADER.titleY, w: contentW, h: HEADER.titleHeight });
    }

    let currentY = CONTENT_ZONE_Y;

    if (slide.subtitle && !isCover && !customBoxes) {
      const size = fitFontSize([slide.subtitle], contentW, 0.5, 16, 14);
      pptxSlide.addText(slide.subtitle, { x: contentX, y: currentY, w: contentW, h: 0.5, fontSize: size, color: mutedColor, fontFace: bodyFont.name, align: "left", valign: "top" });
      currentY += 0.6;
    }

    // Layout-specific content
    switch (customBoxes ? ("Custom" as const) : slide.layout) {
      case "Custom": {
        for (const box of customBoxes ?? []) {
          const bx = (box.x / 100) * SLIDE_WIDTH_IN;
          const by = (box.y / 100) * SLIDE_HEIGHT_IN;
          const bw = (box.w / 100) * SLIDE_WIDTH_IN;
          const bh = (box.h / 100) * SLIDE_HEIGHT_IN;
          const listFor = (): string[] => {
            if (box.kind === "body") return slide.bullets;
            if (box.kind === "left" || box.kind === "right") return columnItems(slide)[box.kind];
            return box.bullets ?? [];
          };
          if (box.kind === "title") {
            setTitle(pptxSlide, slide.title, isCover ? 40 : 28, false, { x: bx, y: by, w: bw, h: bh }, "left", "middle");
          } else if (box.kind === "visual") {
            placeVisual(slide, pptxSlide, bx, by, bw, bh);
          } else if (box.kind === "equation") {
            if (slide.equation) renderEquation(pptxSlide, slide.equation, bx, by, bw, bh);
          } else if (box.kind === "table") {
            if (slide.table) {
              const { headers, rows = [] } = slide.table;
              pptxSlide.addTable(tableRowsFor(headers, rows, 12, 14), { x: bx, y: by, w: bw, fontFace: bodyFont.name });
            }
          } else {
            const items = listFor().filter((item) => item.trim());
            if (items.length > 0) renderBulletCard(pptxSlide, bx, by, bw, bh, items);
          }
        }
        break;
      }

      case "Title": {
        // Fixed cover grid: title (master placeholder, y 1.3-2.9), rule, subtitle, cards.
        const textW = coverHasVisual ? contentW * COVER_TEXT_SHARE : contentW;
        setTitle(pptxSlide, slide.title, 40, true, { x: contentX, y: 1.3, w: textW, h: 1.6 }, "center");
        if (coverHasVisual) {
          placeVisual(slide, pptxSlide, contentX + textW + 0.3, 1.0, contentW - textW - 0.3, 3.8);
        }
        pptxSlide.addShape(pres.ShapeType.rect, { x: contentX + textW * 0.25, y: 3.05, w: textW * 0.5, h: 0.04, fill: { color: accentColor } });
        if (slide.subtitle) {
          const size = fitFontSize([slide.subtitle], textW * 0.7, 1.4, 20, 14);
          pptxSlide.addText(slide.subtitle, { x: contentX + textW * 0.15, y: 3.3, w: textW * 0.7, h: 1.4, fontSize: size, color: mutedColor, fontFace: bodyFont.name, align: "center", valign: "top", lineSpacingMultiple: 1.2 });
        }
        if (slide.bullets.length > MAX_COVER_CARDS) {
          // Cards get too narrow to read, so longer lists use two columns.
          const mid = Math.ceil(slide.bullets.length / 2);
          const colW = (contentW - 0.3) / 2;
          const listOptions = { fontSize: 16, minFontSize: 11 };
          renderBulletCard(pptxSlide, contentX, COVER_LIST_Y, colW, COVER_LIST_H, slide.bullets.slice(0, mid), listOptions);
          renderBulletCard(pptxSlide, contentX + colW + 0.3, COVER_LIST_Y, colW, COVER_LIST_H, slide.bullets.slice(mid), listOptions);
        } else if (slide.bullets.length > 0) {
          const cardCount = slide.bullets.length;
          const gap = 0.2;
          const cardW = (contentW - (cardCount - 1) * gap) / cardCount;
          const cardH = 1.3;
          const cardY = 5.1;
          const badgeSize = 0.34;
          for (let i = 0; i < cardCount; i += 1) {
            const cardX = contentX + i * (cardW + gap);
            const badgeX = cardX + 0.18;
            const badgeY = cardY + 0.16;
            const textBoxW = cardW - (badgeSize + 0.5);
            pptxSlide.addShape(pres.ShapeType.rect, { x: cardX, y: cardY, w: cardW, h: cardH, fill: { color: surfaceColor }, line: { color: surfaceBorderColor, width: 0.75 } });
            pptxSlide.addShape(pres.ShapeType.rect, { x: badgeX, y: badgeY, w: badgeSize, h: badgeSize, fill: { color: accentColor } });
            pptxSlide.addText(`${i + 1}`, { x: badgeX, y: badgeY, w: badgeSize, h: badgeSize, fontSize: 12, bold: true, color: onAccent, fontFace: headingFont.name, align: "center", valign: "middle" });
            pptxSlide.addText(slide.bullets[i], { x: badgeX + badgeSize + 0.14, y: badgeY, w: textBoxW, h: cardH - 0.3, fontSize: fitFontSize([slide.bullets[i]], textBoxW, cardH - 0.3, 14), color: textColor, fontFace: bodyFont.name, align: "left", valign: "top", lineSpacingMultiple: 1.2 });
          }
        }
        break;
      }

      case "Agenda": {
        const itemCount = slide.bullets.length;
        const itemH = Math.min(0.85, (CONTENT_ZONE_BOTTOM - currentY - 0.2) / Math.max(itemCount, 1));
        for (let i = 0; i < itemCount; i += 1) {
          const bullet = slide.bullets[i];
          const itemY = currentY + i * (itemH + 0.12);
          const size = fitFontSize([bullet], contentW - 0.8, itemH - 0.1, 20);
          pptxSlide.addShape(pres.ShapeType.rect, { x: contentX, y: itemY, w: 0.6, h: itemH, fill: { color: accentColor } });
          pptxSlide.addText(`${i + 1}`, { x: contentX, y: itemY, w: 0.6, h: itemH, fontSize: 22, bold: true, color: onAccent, fontFace: headingFont.name, align: "center", valign: "middle" });
          pptxSlide.addText(bullet, { x: contentX + 0.75, y: itemY + 0.04, w: contentW - 0.8, h: itemH - 0.08, fontSize: size, color: textColor, fontFace: bodyFont.name, align: "left", valign: "middle" });
        }
        break;
      }

      case "Definition":
      case "Summary":
      case "ExamQA":
      case "ConceptDiagram": {
        const hasVisual = slideHasVisual(slide);
        const withEquation = slide.layout !== "ConceptDiagram" && Boolean(slide.equation);
        // Reserve the equation row before sizing the card and the visual.
        const equationH = withEquation ? 0.7 : 0;
        const zoneH = CONTENT_ZONE_BOTTOM - currentY - (withEquation ? equationH + 0.15 : 0.2);

        if (hasVisual) {
          const leftW = contentW * 0.55;
          const rightX = contentX + leftW + 0.25;
          const rightW = contentW - leftW - 0.25;
          const paneH = Math.min(4.8, zoneH);

          if (slide.bullets.length > 0) {
            renderBulletCard(pptxSlide, contentX, currentY, leftW, paneH, slide.bullets);
          }
          placeVisual(slide, pptxSlide, rightX, currentY, rightW, paneH);
        } else {
          renderBulletColumns(pptxSlide, contentX, currentY, contentW, Math.min(4.5, zoneH), slide.bullets);
        }

        if (withEquation && slide.equation) {
          renderEquation(pptxSlide, slide.equation, contentX, CONTENT_ZONE_BOTTOM - equationH, contentW, equationH);
        }
        break;
      }

      case "WorkedExample": {
        const hasVisual = slideHasVisual(slide);
        const leftW = hasVisual ? contentW * 0.55 : contentW;
        let textY = currentY;

        if (slide.equation) {
          renderEquation(pptxSlide, slide.equation, contentX, textY, leftW, 0.7);
          textY += 0.85;
        }

        if (hasVisual) {
          const rightX = contentX + leftW + 0.25;
          const rightW = contentW - leftW - 0.25;
          if (slide.bullets.length > 0) {
            renderBulletCard(pptxSlide, contentX, textY, leftW, Math.min(CONTENT_ZONE_BOTTOM - textY - 0.2, 4.5), slide.bullets);
          }
          placeVisual(slide, pptxSlide, rightX, currentY, rightW, Math.min(4.8, CONTENT_ZONE_BOTTOM - currentY - 0.2));
        } else {
          renderBulletColumns(pptxSlide, contentX, textY, contentW, Math.min(4.5, CONTENT_ZONE_BOTTOM - textY - 0.2), slide.bullets);
        }
        break;
      }

      case "ComparisonTable": {
        if (slide.table && unit.tableRows) {
          const { headers } = slide.table;
          const colW = comparisonColumns(headers.length, contentW);
          const fontSize = unit.tableFontSize ?? 14;
          const rowHeights = unit.tableHeights ?? [];
          const tableY = Math.max(currentY, CONTENT_ZONE_Y);

          pptxSlide.addTable(
            tableRowsFor(headers, unit.tableRows, fontSize, fontSize + 2, [6, 10, 6, 10]),
            { x: contentX, y: tableY, w: contentW, colW, rowH: [TABLE_HEADER_H, ...rowHeights], fontFace: bodyFont.name },
          );

          if (unit.last && !unit.continued && unit.tableRows.length < 4 && slide.bullets.length > 0) {
            const tableH = TABLE_HEADER_H + rowHeights.reduce((sum, h) => sum + h, 0);
            renderCallout(pptxSlide, contentX, tableY + tableH + 0.25, contentW, 1.15, "Key Takeaway", slide.bullets[0]);
          }
        } else if (slide.bullets.length > 0) {
          const mid = Math.ceil(slide.bullets.length / 2);
          const colW = (contentW - 0.3) / 2;
          const cardH = Math.min(CONTENT_ZONE_BOTTOM - currentY - 0.2, 4.5);
          renderBulletCard(pptxSlide, contentX, currentY, colW, cardH, slide.bullets.slice(0, mid));
          renderBulletCard(pptxSlide, contentX + colW + 0.3, currentY, colW, cardH, slide.bullets.slice(mid));
        }
        break;
      }

      case "TwoColumn": {
        const { left: leftBullets, right: rightBullets } = columnItems(slide);
        const hasVisual = slideHasVisual(slide);
        // With a picture, the columns share the left 60% and the visual sits right.
        const columnsW = hasVisual ? contentW * 0.6 : contentW;
        const colW = (columnsW - 0.3) / 2;
        const cardH = Math.min(5.0, CONTENT_ZONE_BOTTOM - currentY - 0.2);
        renderBulletCard(pptxSlide, contentX, currentY, colW, cardH, leftBullets);
        renderBulletCard(pptxSlide, contentX + colW + 0.3, currentY, colW, cardH, rightBullets);
        if (hasVisual) {
          placeVisual(slide, pptxSlide, contentX + columnsW + 0.25, currentY, contentW - columnsW - 0.25, cardH);
        }
        break;
      }

      default: {
        if (slide.bullets.length > 0) {
          const mid = Math.ceil(slide.bullets.length / 2);
          const colW = (contentW - 0.3) / 2;
          const cardH = Math.min(CONTENT_ZONE_BOTTOM - currentY - 0.2, 4.5);
          renderBulletCard(pptxSlide, contentX, currentY, colW, cardH, slide.bullets.slice(0, mid));
          renderBulletCard(pptxSlide, contentX + colW + 0.3, currentY, colW, cardH, slide.bullets.slice(mid));
        }
      }
    }

    addFooter(pptxSlide);

    if (!unit.continued) {
      const citationText = formatAllCitations(slide.citations, sourceTitles);
      const notesParts: string[] = [];
      if (slide.speakerNotes) notesParts.push(slide.speakerNotes);
      if (customBoxes && slide.subtitle) {
        notesParts.push(`Subtitle: ${slide.subtitle}`);
      }
      const undrawn = undrawnBullets(slide);
      if (undrawn.length > 0) {
        notesParts.push(`Also on this slide:\n${undrawn.map((bullet) => `- ${bullet}`).join("\n")}`);
      }
      if (citationText) notesParts.push(citationText);
      if (notesParts.length > 0) {
        pptxSlide.addNotes(notesParts.join("\n\n"));
      }
    }
  }

  const buffer = await pres.write({ outputType: "nodebuffer" }) as Buffer;
  return buffer;
}
