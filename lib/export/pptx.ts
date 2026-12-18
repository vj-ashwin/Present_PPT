import PptxGenJS from "pptxgenjs";
import type { SlideDeck, Citation } from "@/lib/validation/slide-schema";
import type { SlideTheme } from "@/lib/validation/theme-schema";
import {
  resolveSlideVisual,
  type SlideVisual,
} from "@/lib/visuals/resolve-slide-visual";

type DeckSlide = SlideDeck["slides"][number];

export interface ExportOptions {
  deck: SlideDeck;
  theme: SlideTheme;
  mermaidPngDataUrls?: Record<string, string>;
  slideImages?: Record<
    string,
    { base64: string; contentType: string; width: number; height: number }
  >;
  institutionName?: string | null;
  institutionLogoDataUrl?: string | null;
}

// ============================================================================
// 16:9 WIDESCREEN GRID SYSTEM
// ============================================================================
const SLIDE_WIDTH_IN = 13.333; // 16:9 widescreen
const SLIDE_HEIGHT_IN = 7.5;
const MARGIN_IN = 0.65;
const CONTENT_WIDTH_IN = SLIDE_WIDTH_IN - 2 * MARGIN_IN; // 12.033"

const BREADCRUMB_Y = 0.48;
const TITLE_Y = 0.65; // Moved up slightly for better spacing
const DIVIDER_RULE_Y = 1.38;
const CONTENT_ZONE_Y = 1.55;
const CONTENT_ZONE_H = 5.30;
const CONTENT_ZONE_BOTTOM = CONTENT_ZONE_Y + CONTENT_ZONE_H; // 6.85
const FOOTER_Y = 6.95;

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return { r, g, b };
}

function rgbToPptxColor({ r, g, b }: { r: number; g: number; b: number }): string {
  return `${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`.toUpperCase();
}

function splitFontStack(stack: string): { name: string; fallback: string } {
  const parts = stack.split(",").map((s) => s.trim().replace(/^["']|["']$/g, ""));
  return { name: parts[0], fallback: parts.slice(1).join(", ") };
}

function formatCitation(citation: Citation): string {
  const loc = citation.location;
  let locStr = "";
  if (loc.kind === "page") locStr = `p. ${loc.page}`;
  else if (loc.kind === "timestamp") locStr = `${loc.seconds}s`;
  else if (loc.kind === "url") locStr = loc.url;
  const heading = citation.headingPath.length > 0 ? ` — ${citation.headingPath.join(" > ")}` : "";
  return `[${citation.sourceId}] ${locStr}${heading}`;
}

function formatAllCitations(citations: Citation[]): string {
  if (citations.length === 0) return "";
  return "Sources:\n" + citations.map((c, i) => `${i + 1}. ${formatCitation(c)}`).join("\n");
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

export async function buildPptxBuffer(options: ExportOptions): Promise<Buffer> {
  const { deck, theme, mermaidPngDataUrls = {}, slideImages = {}, institutionName = null, institutionLogoDataUrl = null } = options;

  const pres = new PptxGenJS();
  pres.layout = "LAYOUT_WIDE";

  const headingFont = splitFontStack(theme.headingFont);
  const bodyFont = splitFontStack(theme.bodyFont);

  const bgColor = rgbToPptxColor(hexToRgb(theme.background));
  const primaryColor = rgbToPptxColor(hexToRgb(theme.primary));
  const accentColor = rgbToPptxColor(hexToRgb(theme.accent));
  const textColor = rgbToPptxColor(hexToRgb(theme.text));
  const mutedColor = rgbToPptxColor(hexToRgb(theme.muted));
  const surfaceColor = rgbToPptxColor(hexToRgb(theme.surface));
  const surfaceBorderColor = "D1D5DB";

  // ========================================================================
  // HELPER FUNCTIONS
  // ========================================================================

  function addBackground(slide: PptxGenJS.Slide): void {
    slide.addShape(pres.ShapeType.rect, {
      x: 0, y: 0, w: SLIDE_WIDTH_IN, h: SLIDE_HEIGHT_IN,
      fill: { color: bgColor }
    });
  }

  function addHeaderBar(slide: PptxGenJS.Slide): void {
    slide.addShape(pres.ShapeType.rect, { x: 0, y: 0, w: SLIDE_WIDTH_IN, h: 0.08, fill: { color: primaryColor } });
    slide.addShape(pres.ShapeType.rect, { x: 0, y: 0.08, w: SLIDE_WIDTH_IN, h: 0.025, fill: { color: accentColor } });
  }

  function addSideBar(slide: PptxGenJS.Slide): void {
    slide.addShape(pres.ShapeType.rect, { x: 0, y: 0, w: 0.06, h: SLIDE_HEIGHT_IN, fill: { color: primaryColor } });
  }

  function addFooter(slide: PptxGenJS.Slide, slideNumber: number, totalSlides: number, showPageNumber = true): void {
    // A single header breadcrumb carries the deck context. The footer only adds
    // quiet page furniture, never a second "Theme · Slide X / N".
    if (institutionName) {
      slide.addText(institutionName, { x: MARGIN_IN, y: FOOTER_Y, w: CONTENT_WIDTH_IN * 0.5, h: 0.3, fontSize: 11, color: mutedColor, fontFace: bodyFont.name, align: "left" });
    }
    if (showPageNumber) {
      slide.addText(`${slideNumber} / ${totalSlides}`, { x: MARGIN_IN, y: FOOTER_Y, w: CONTENT_WIDTH_IN, h: 0.3, fontSize: 11, color: mutedColor, fontFace: bodyFont.name, align: "right" });
    }
  }

  function addInstitutionLogo(slide: PptxGenJS.Slide): void {
    if (institutionLogoDataUrl) {
      slide.addImage({ data: institutionLogoDataUrl, x: SLIDE_WIDTH_IN - 1.2, y: 0.15, w: 1.0, h: 0.4, sizing: { type: "contain", w: 1.0, h: 0.4 } });
    }
  }

  function renderCallout(slide: PptxGenJS.Slide, x: number, y: number, w: number, h: number, title: string, body: string, options?: { titleColor?: string; bodyColor?: string; bgColor?: string; borderColor?: string }): void {
    const bg = options?.bgColor ?? surfaceColor;
    const border = options?.borderColor ?? accentColor;
    const titleClr = options?.titleColor ?? primaryColor;
    const bodyClr = options?.bodyColor ?? textColor;

    slide.addShape(pres.ShapeType.rect, { x, y, w, h, fill: { color: bg }, line: { color: border, width: 1.0 } });
    slide.addText(title, { x: x + 0.2, y: y + 0.15, w: w - 0.4, h: 0.4, fontSize: 16, bold: true, color: titleClr, fontFace: headingFont.name, align: "left" });
    slide.addText(body, { x: x + 0.2, y: y + 0.5, w: w - 0.4, h: h - 0.65, fontSize: 15, color: bodyClr, fontFace: bodyFont.name, align: "left", valign: "top", lineSpacingMultiple: 1.25, paraSpaceAfter: 10 });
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

  /** Fits an image inside the box without stretching and centres it. */
  function addContainedImage(slide: PptxGenJS.Slide, data: string, dimensions: { width: number; height: number }, x: number, y: number, w: number, h: number, altText: string): void {
    const scale = Math.min(w / dimensions.width, h / dimensions.height);
    const drawW = dimensions.width * scale;
    const drawH = dimensions.height * scale;
    slide.addImage({
      data,
      x: x + (w - drawW) / 2,
      y: y + (h - drawH) / 2,
      w: drawW,
      h: drawH,
      altText,
    });
  }

  function resolveForExport(slide: DeckSlide): { visual: SlideVisual; imageFailed: boolean } {
    const mermaidPng = mermaidPngDataUrls[slide.id];
    const visual = resolveSlideVisual(slide, { diagramAvailable: Boolean(mermaidPng) });
    if (visual.kind === "image" && !slideImages[slide.id]) {
      // The picked image could not be loaded. Fall back to the diagram when
      // there is one; otherwise keep the pane and mark it visibly.
      const diagram = mermaidPng
        ? resolveSlideVisual({ ...slide, visualPreference: "diagram" })
        : null;
      return {
        visual: diagram?.kind === "diagram" ? diagram : visual,
        imageFailed: true,
      };
    }
    return { visual, imageFailed: false };
  }

  function placeVisual(slide: DeckSlide, pptxSlide: PptxGenJS.Slide, x: number, y: number, w: number, h: number): void {
    const { visual, imageFailed } = resolveForExport(slide);

    if (visual.kind === "diagram") {
      const png = mermaidPngDataUrls[slide.id];
      if (png) addPngContained(pptxSlide, png, x, y, w, h, visual.alt);
      return;
    }

    const loaded = slideImages[slide.id];
    if (visual.kind === "image" && loaded) {
      addContainedImage(
        pptxSlide,
        `data:${loaded.contentType};base64,${loaded.base64}`,
        { width: loaded.width, height: loaded.height },
        x, y, w, h,
        visual.alt,
      );
      return;
    }

    if (imageFailed) {
      pptxSlide.addShape(pres.ShapeType.rect, { x, y, w, h, fill: { color: surfaceColor }, line: { color: surfaceBorderColor, width: 0.75, dashType: "dash" } });
      pptxSlide.addText("Image could not be loaded", { x, y, w, h, fontSize: 16, italic: true, color: mutedColor, fontFace: bodyFont.name, align: "center", valign: "middle" });
    }
  }

  function slideHasVisual(slide: DeckSlide): boolean {
    return resolveForExport(slide).visual.kind !== "none";
  }

  function getBulletFontSize(bulletCount: number): number {
    if (bulletCount <= 4) return 20;
    if (bulletCount <= 7) return 18;
    return 16;
  }

  // PowerPoint only applies shrink-on-overflow after the text is edited, so the
  // size is estimated here to keep long bullets inside their card on open.
  function fitFontSize(bullets: string[], widthIn: number, heightIn: number, start: number): number {
    for (let size = start; size > 11; size -= 1) {
      const charsPerLine = Math.max(8, Math.floor((widthIn * 72) / (size * 0.52)));
      const lines = bullets.reduce((total, bullet) => total + Math.max(1, Math.ceil(bullet.length / charsPerLine)), 0);
      const needed = lines * ((size * 1.2 * 1.15) / 72) + bullets.length * (8 / 72);
      if (needed <= heightIn) return size;
    }
    return 11;
  }

  function renderBulletCard(slide: PptxGenJS.Slide, x: number, y: number, w: number, h: number, bullets: string[], options?: { fontSize?: number; color?: string; fontFace?: string }): void {
    const fontSize = fitFontSize(bullets, w - 0.3 - 0.25, h - 0.24, options?.fontSize ?? getBulletFontSize(bullets.length));
    const color = options?.color ?? textColor;
    const fontFace = options?.fontFace ?? bodyFont.name;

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
      color,
      fontFace,
      align: "left",
      // Centre the list inside the card so a five-bullet slide does not hug the
      // top edge while the matching visual column sits vertically centred.
      valign: "middle",
      lineSpacingMultiple: 1.15,
      paraSpaceAfter: 8,
      margin: 0,
      fit: "shrink",
    });
  }

  /**
   * Uses the full content width when a slide has no usable visual. The slide
   * schema caps bullets at five, so a short list fits one comfortable card;
   * the card height follows the estimated line count and is vertically centred
   * instead of stretching to the full content zone and leaving dead space.
   * Longer lists fall back to two balanced columns.
   */
  function renderBulletColumns(slide: PptxGenJS.Slide, x: number, y: number, w: number, h: number, bullets: string[]): void {
    if (bullets.length === 0) return;

    if (bullets.length <= 5) {
      const fontSize = getBulletFontSize(bullets.length);
      const charsPerLine = Math.max(
        40,
        Math.floor(((w - 0.5) * 120) / fontSize),
      );
      const lines = bullets.reduce(
        (total, bullet) =>
          total + Math.max(1, Math.ceil(bullet.length / charsPerLine)),
        0,
      );
      const textHeight =
        lines * ((fontSize * 1.18) / 72) + bullets.length * (8 / 72);
      const cardHeight = Math.min(h, Math.max(2.3, 0.24 + textHeight));
      const cardY = y + (h - cardHeight) / 2;

      renderBulletCard(slide, x, cardY, w, cardHeight, bullets, { fontSize });
      return;
    }

    const mid = Math.ceil(bullets.length / 2);
    const colW = (w - 0.3) / 2;
    renderBulletCard(slide, x, y, colW, h, bullets.slice(0, mid));
    renderBulletCard(slide, x + colW + 0.3, y, colW, h, bullets.slice(mid));
  }

  // ========================================================================
  // MAIN SLIDE RENDERING LOOP
  // ========================================================================

  for (let index = 0; index < deck.slides.length; index += 1) {
    const slide = deck.slides[index];
    const pptxSlide = pres.addSlide();

    addBackground(pptxSlide);

    switch (theme.headerStyle) {
      case "bar": addHeaderBar(pptxSlide); break;
      case "side": addSideBar(pptxSlide); break;
      case "rule": break;
    }

    addInstitutionLogo(pptxSlide);

    const contentX = MARGIN_IN + (theme.headerStyle === "side" ? 0.12 : 0);
    const contentW = CONTENT_WIDTH_IN - (theme.headerStyle === "side" ? 0.12 : 0);

    const isCover = slide.layout === "Title";
    // Slides edited on the free-form canvas place every element themselves.
    const customBoxes = slide.boxes && slide.boxes.length > 0 ? slide.boxes : null;

    if (!isCover || customBoxes) {
      // Header zone: deck context. Page numbers live only in the footer, so
      // the reader never sees the same "X / N" twice on one slide.
      pptxSlide.addText(deck.title, { x: contentX, y: BREADCRUMB_Y, w: contentW, h: 0.25, fontSize: 11, color: mutedColor, fontFace: bodyFont.name, align: "left" });

      if (!customBoxes) {
        pptxSlide.addText(slide.title, { x: contentX, y: TITLE_Y, w: contentW, h: 0.65, fontSize: 28, bold: true, color: primaryColor, fontFace: headingFont.name, align: "left", valign: "bottom" });
      }

      if (theme.headerStyle === "rule" && !customBoxes) {
        pptxSlide.addShape(pres.ShapeType.rect, { x: contentX, y: DIVIDER_RULE_Y, w: contentW * 0.18, h: 0.02, fill: { color: accentColor } });
      }
    }

    let currentY = CONTENT_ZONE_Y;

    if (slide.subtitle && !isCover && !customBoxes) {
      pptxSlide.addText(slide.subtitle, { x: contentX, y: currentY, w: contentW, h: 0.7, fontSize: 15, color: mutedColor, fontFace: bodyFont.name, align: "left" });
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
            if (box.kind === "left") return slide.leftColumn ?? [];
            if (box.kind === "right") return slide.rightColumn ?? [];
            return box.bullets ?? [];
          };
          if (box.kind === "title") {
            pptxSlide.addText(slide.title, { x: bx, y: by, w: bw, h: bh, fontSize: isCover ? 40 : 28, bold: true, color: primaryColor, fontFace: headingFont.name, align: "left", valign: "middle", fit: "shrink" });
          } else if (box.kind === "visual") {
            placeVisual(slide, pptxSlide, bx, by, bw, bh);
          } else if (box.kind === "equation") {
            if (slide.equation) pptxSlide.addText(slide.equation, { x: bx, y: by, w: bw, h: bh, fontSize: 20, bold: true, color: primaryColor, fontFace: "Consolas", align: "center", valign: "middle", fit: "shrink" });
          } else if (box.kind === "table") {
            if (slide.table) {
              const { headers, rows = [] } = slide.table;
              const cellBorder = (color: string, pt: number): [PptxGenJS.BorderProps, PptxGenJS.BorderProps, PptxGenJS.BorderProps, PptxGenJS.BorderProps] => [
                { type: "solid", color, pt }, { type: "solid", color, pt }, { type: "solid", color, pt }, { type: "solid", color, pt },
              ];
              const headRow = headers.map((h) => ({ text: h, options: { fontSize: 14, bold: true, color: "#FFFFFF", fill: { color: primaryColor }, fontFace: headingFont.name, align: "center" as const, valign: "middle" as const, border: cellBorder(primaryColor, 1) } }));
              const bodyRows = rows.map((row, ri) => headers.map((_, ci) => ({ text: row[ci] ?? "", options: { fontSize: 12, color: textColor, fontFace: bodyFont.name, align: "left" as const, valign: "middle" as const, border: cellBorder("D1D5DB", 0.75), fill: { color: ri % 2 === 1 ? surfaceColor : "#FFFFFF" } } })));
              pptxSlide.addTable([headRow, ...bodyRows], { x: bx, y: by, w: bw, fontFace: bodyFont.name });
            }
          } else {
            const items = listFor().filter((item) => item.trim());
            if (items.length > 0) renderBulletCard(pptxSlide, bx, by, bw, bh, items);
          }
        }
        break;
      }

      case "Title": {
        const coverVisual = slideHasVisual(slide);
        const textW = coverVisual ? contentW * 0.55 : contentW;
        if (coverVisual) {
          placeVisual(slide, pptxSlide, contentX + textW + 0.3, 1.0, contentW - textW - 0.3, 3.4);
        }
        pptxSlide.addText(slide.title, { x: contentX, y: 2.0, w: textW, h: 1.4, fontSize: 40, bold: true, color: primaryColor, fontFace: headingFont.name, align: "center", valign: "middle" });
        pptxSlide.addShape(pres.ShapeType.rect, { x: contentX + textW * 0.25, y: 3.6, w: textW * 0.5, h: 0.04, fill: { color: accentColor } });
        if (slide.subtitle) {
          pptxSlide.addText(slide.subtitle, { x: contentX + textW * 0.15, y: 3.8, w: textW * 0.7, h: 0.7, fontSize: 20, color: mutedColor, fontFace: bodyFont.name, align: "center", lineSpacingMultiple: 1.5 });
        }
        if (slide.bullets.length > 0) {
          const cardCount = Math.min(slide.bullets.length, 4);
          const cardW = (contentW - (cardCount - 1) * 0.2) / cardCount;
          const cardH = 1.1;
          const startX = contentX + (contentW - (cardCount * cardW + (cardCount - 1) * 0.2)) / 2;
          const cardY = 4.6;
          for (let i = 0; i < cardCount; i += 1) {
            const cardX = startX + i * (cardW + 0.2);
            const bullet = slide.bullets[i];
            const badgeSize = 0.34;
            const badgeX = cardX + 0.18;
            const badgeY = cardY + 0.16;
            pptxSlide.addShape(pres.ShapeType.rect, { x: cardX, y: cardY, w: cardW, h: cardH, fill: { color: surfaceColor }, line: { color: surfaceBorderColor, width: 0.75 } });
            pptxSlide.addShape(pres.ShapeType.rect, { x: badgeX, y: badgeY, w: badgeSize, h: badgeSize, fill: { color: accentColor } });
            pptxSlide.addText(`${i + 1}`, { x: badgeX, y: badgeY, w: badgeSize, h: badgeSize, fontSize: 12, bold: true, color: "#FFFFFF", fontFace: headingFont.name, align: "center", valign: "middle" });
            pptxSlide.addText(bullet, { x: badgeX + badgeSize + 0.14, y: badgeY, w: cardW - (badgeSize + 0.5), h: cardH - 0.3, fontSize: 14, color: textColor, fontFace: bodyFont.name, align: "left", valign: "top", lineSpacingMultiple: 1.3 });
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
          pptxSlide.addShape(pres.ShapeType.rect, { x: contentX, y: itemY, w: 0.6, h: itemH, fill: { color: primaryColor } });
          pptxSlide.addText(`${i + 1}`, { x: contentX, y: itemY + 0.05, w: 0.6, h: itemH, fontSize: 22, bold: true, color: "#FFFFFF", fontFace: headingFont.name, align: "center", valign: "middle" });
          pptxSlide.addText(bullet, { x: contentX + 0.75, y: itemY + 0.08, w: contentW - 0.8, h: itemH - 0.1, fontSize: 20, bold: true, color: accentColor, fontFace: headingFont.name, align: "left", valign: "middle" });
        }
        break;
      }

      case "Definition":
      case "Summary":
      case "ExamQA": {
        const hasVisual = slideHasVisual(slide);

        if (hasVisual) {
          const leftW = contentW * 0.55;
          const rightX = contentX + leftW + 0.25;
          const rightW = contentW - leftW - 0.25;
          const visualH = 4.8;

          if (slide.bullets.length > 0) {
            renderBulletCard(pptxSlide, contentX, currentY, leftW, Math.min(CONTENT_ZONE_BOTTOM - currentY - 0.2, visualH + 0.3), slide.bullets);
          }

          placeVisual(slide, pptxSlide, rightX, currentY, rightW, visualH);
          if (slide.equation) {
            pptxSlide.addText(slide.equation, { x: contentX, y: currentY + visualH + 0.3, w: contentW, h: 0.6, fontSize: 16, bold: true, color: primaryColor, fontFace: "Consolas, 'Courier New', monospace", align: "center" });
          }
        } else {
          renderBulletColumns(
            pptxSlide,
            contentX,
            currentY,
            contentW,
            Math.min(4.5, CONTENT_ZONE_BOTTOM - currentY - 0.2),
            slide.bullets,
          );
        }
        break;
      }

      case "ConceptDiagram": {
        const hasVisual = slideHasVisual(slide);

        if (hasVisual) {
          const leftW = contentW * 0.55;
          const rightX = contentX + leftW + 0.25;
          const rightW = contentW - leftW - 0.25;
          const visualH = 4.8;

          if (slide.bullets.length > 0) {
            renderBulletCard(pptxSlide, contentX, currentY, leftW, Math.min(CONTENT_ZONE_BOTTOM - currentY - 0.2, visualH + 0.3), slide.bullets);
          }

          placeVisual(slide, pptxSlide, rightX, currentY, rightW, visualH);
        } else {
          renderBulletColumns(
            pptxSlide,
            contentX,
            currentY,
            contentW,
            Math.min(4.5, CONTENT_ZONE_BOTTOM - currentY - 0.2),
            slide.bullets,
          );
        }
        break;
      }

      case "WorkedExample": {
        const hasVisual = slideHasVisual(slide);

        if (hasVisual) {
          const leftW = contentW * 0.55;
          const rightX = contentX + leftW + 0.25;
          const rightW = contentW - leftW - 0.25;

          if (slide.equation) {
            pptxSlide.addText(slide.equation, { x: contentX, y: currentY, w: leftW, h: 0.7, fontSize: 16, bold: true, color: primaryColor, fontFace: "Consolas, 'Courier New', monospace", align: "center" });
            currentY += 0.85;
          }

          if (slide.bullets.length > 0) {
            renderBulletCard(pptxSlide, contentX, currentY, leftW, Math.min(CONTENT_ZONE_BOTTOM - currentY - 0.2, 4.5), slide.bullets);
          }

          placeVisual(slide, pptxSlide, rightX, CONTENT_ZONE_Y, rightW, 4.8);
        } else {
          if (slide.equation) {
            pptxSlide.addText(slide.equation, { x: contentX, y: currentY, w: contentW, h: 0.7, fontSize: 16, bold: true, color: primaryColor, fontFace: "Consolas, 'Courier New', monospace", align: "center" });
            currentY += 0.85;
          }

          renderBulletColumns(
            pptxSlide,
            contentX,
            currentY,
            contentW,
            Math.min(4.5, CONTENT_ZONE_BOTTOM - currentY - 0.2),
            slide.bullets,
          );
        }
        break;
      }

      case "ComparisonTable": {
        if (slide.table) {
          const { headers, rows = [] } = slide.table;
          const colWeights = headers.length === 2 ? [3.6, 8.43] : headers.length === 3 ? [2.8, 5.43, 3.8] : Array(headers.length).fill(12 / headers.length);
          const colW = colWeights.map(w => (w / colWeights.reduce((a, b) => a + b, 0)) * contentW);

          const headerRows = headers.map(h => {
            const border: [PptxGenJS.BorderProps, PptxGenJS.BorderProps, PptxGenJS.BorderProps, PptxGenJS.BorderProps] = [
              { type: "solid", color: primaryColor, pt: 1 },
              { type: "solid", color: primaryColor, pt: 1 },
              { type: "solid", color: primaryColor, pt: 1 },
              { type: "solid", color: primaryColor, pt: 1 },
            ];
            return { text: h, options: { fontSize: 16, bold: true, color: "#FFFFFF", fill: { color: primaryColor }, fontFace: headingFont.name, align: "center" as const, valign: "middle" as const, border, margin: [8, 12, 8, 12] as [number, number, number, number] } };
          });
          const dataRows = rows.map((row, ri) => {
            return row.map((cell) => {
              const border: [PptxGenJS.BorderProps, PptxGenJS.BorderProps, PptxGenJS.BorderProps, PptxGenJS.BorderProps] = [
                { type: "solid", color: "D1D5DB", pt: 0.75 },
                { type: "solid", color: "D1D5DB", pt: 0.75 },
                { type: "solid", color: "D1D5DB", pt: 0.75 },
                { type: "solid", color: "D1D5DB", pt: 0.75 },
              ];
              return { text: cell, options: { fontSize: 14, color: textColor, fontFace: bodyFont.name, align: "left" as const, valign: "middle" as const, border, fill: { color: ri % 2 === 1 ? surfaceColor : "#FFFFFF" }, margin: [8, 12, 8, 12] as [number, number, number, number] } };
            });
          });
          const tableData = [headerRows, ...dataRows];

          pptxSlide.addTable(tableData, { x: contentX, y: Math.max(currentY, CONTENT_ZONE_Y), w: contentW, colW: colW.map(w => (w / colW.reduce((a, b) => a + b, 0)) * contentW), rowH: 0.8, fontFace: bodyFont.name });

          if (rows.length < 4 && slide.bullets.length > 0) {
            const takeawayY = Math.max(currentY, CONTENT_ZONE_Y) + (rows.length + 1) * 0.8 + 0.2 + 0.2;
            renderCallout(pptxSlide, contentX, takeawayY, contentW, 1.15, "Key Takeaway", slide.bullets[0], { titleColor: primaryColor, bodyColor: textColor, bgColor: surfaceColor, borderColor: accentColor });
          }
        } else if (slide.bullets.length > 0) {
          const mid = Math.ceil(slide.bullets.length / 2);
          const leftBullets = slide.bullets.slice(0, mid);
          const rightBullets = slide.bullets.slice(mid);
          const colW = (contentW - 0.3) / 2;
          renderBulletCard(pptxSlide, contentX, currentY, colW, Math.min(CONTENT_ZONE_BOTTOM - currentY - 0.2, 4.5), leftBullets);
          renderBulletCard(pptxSlide, contentX + colW + 0.3, currentY, colW, Math.min(CONTENT_ZONE_BOTTOM - currentY - 0.2, 4.5), rightBullets);
        }
        break;
      }

      case "TwoColumn": {
        const leftItems = slide.leftColumn?.filter(i => i.trim()) ?? [];
        const rightItems = slide.rightColumn?.filter(i => i.trim()) ?? [];
        const bullets = slide.bullets ?? [];
        const half = Math.ceil(bullets.length / 2);
        const leftBullets = leftItems.length > 0 ? leftItems : bullets.slice(0, half);
        const rightBullets = rightItems.length > 0 ? rightItems : bullets.slice(half);
        const hasVisual = slideHasVisual(slide);
        // With a picture, the columns share the left 60% and the visual sits right.
        const columnsW = hasVisual ? contentW * 0.6 : contentW;
        const colW = (columnsW - 0.3) / 2;
        const leftX = contentX;
        const rightX = contentX + colW + 0.3;
        const cardH = Math.min(5.0, CONTENT_ZONE_BOTTOM - currentY - 0.2);
        renderBulletCard(pptxSlide, leftX, currentY, colW, cardH, leftBullets);
        renderBulletCard(pptxSlide, rightX, currentY, colW, cardH, rightBullets);
        if (hasVisual) {
          const visualX = contentX + columnsW + 0.25;
          placeVisual(slide, pptxSlide, visualX, currentY, contentW - columnsW - 0.25, cardH);
        }
        break;
      }

      default: {
        if (slide.bullets.length > 0) {
          const mid = Math.ceil(slide.bullets.length / 2);
          const leftBullets = slide.bullets.slice(0, mid);
          const rightBullets = slide.bullets.slice(mid);
          const colW = (contentW - 0.3) / 2;
          renderBulletCard(pptxSlide, contentX, currentY, colW, Math.min(CONTENT_ZONE_BOTTOM - currentY - 0.2, 4.5), leftBullets);
          renderBulletCard(pptxSlide, contentX + colW + 0.3, currentY, colW, Math.min(CONTENT_ZONE_BOTTOM - currentY - 0.2, 4.5), rightBullets);
        }
      }
    }

    addFooter(pptxSlide, index + 1, deck.slides.length, !isCover);

    const citationText = formatAllCitations(slide.citations);
    const notesParts: string[] = [];
    if (slide.speakerNotes) notesParts.push(slide.speakerNotes);
    if (citationText) notesParts.push(citationText);
    if (notesParts.length > 0) {
      pptxSlide.addNotes(notesParts.join("\n\n"));
    }
  }

  const buffer = await pres.write({ outputType: "nodebuffer" }) as Buffer;
  return buffer;
}