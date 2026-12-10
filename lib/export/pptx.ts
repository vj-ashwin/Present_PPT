import PptxGenJS from "pptxgenjs";
import type { SlideDeck, Slide, SlideImage, Citation, LayoutType } from "@/lib/validation/slide-schema";
import type { SlideTheme } from "@/lib/validation/theme-schema";

export interface ExportOptions {
  deck: SlideDeck;
  theme: SlideTheme;
  mermaidPngDataUrls?: Record<string, string>;
  slideImages?: Record<string, { base64: string; contentType: string }>;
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
const CONTENT_HEIGHT_IN = SLIDE_HEIGHT_IN - 2 * MARGIN_IN; // 6.2"

const TOP_MARGIN_Y = 0.0;
const HEADER_ZONE_Y = 0.35;
const BREADCRUMB_Y = 0.48;
const TITLE_Y = 0.65; // Moved up slightly for better spacing
const DIVIDER_RULE_Y = 1.38;
const CONTENT_ZONE_Y = 1.55;
const CONTENT_ZONE_H = 5.30;
const CONTENT_ZONE_BOTTOM = CONTENT_ZONE_Y + CONTENT_ZONE_H; // 6.85
const FOOTER_Y = 6.95;

const LAYOUT_TYPES: LayoutType[] = [
  "Title",
  "Agenda",
  "Definition",
  "ConceptDiagram",
  "WorkedExample",
  "ComparisonTable",
  "TwoColumn",
  "Summary",
  "ExamQA",
];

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

function sanitizeFilename(name: string): string {
  return name
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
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
      fill: { color: bgColor }, line: { color: "none" }
    });
  }

  function addHeaderBar(slide: PptxGenJS.Slide): void {
    slide.addShape(pres.ShapeType.rect, { x: 0, y: 0, w: SLIDE_WIDTH_IN, h: 0.08, fill: { color: primaryColor }, line: { color: "none" } });
    slide.addShape(pres.ShapeType.rect, { x: 0, y: 0.08, w: SLIDE_WIDTH_IN, h: 0.025, fill: { color: accentColor }, line: { color: "none" } });
  }

  function addSideBar(slide: PptxGenJS.Slide): void {
    slide.addShape(pres.ShapeType.rect, { x: 0, y: 0, w: 0.06, h: SLIDE_HEIGHT_IN, fill: { color: primaryColor }, line: { color: "none" } });
  }

  function addDividerRule(slide: PptxGenJS.Slide, x: number, y: number, w: number): void {
    slide.addShape(pres.ShapeType.rect, { x, y, w, h: 0.02, fill: { color: accentColor }, line: { color: "none" } });
  }

  function addFooter(slide: PptxGenJS.Slide, slideNumber: number, totalSlides: number): void {
    // A single header breadcrumb carries the section/theme context. The footer
    // only adds quiet page furniture, never a second "Theme · Slide X / N".
    if (institutionName) {
      slide.addText(institutionName, { x: MARGIN_IN, y: FOOTER_Y, w: CONTENT_WIDTH_IN * 0.5, h: 0.3, fontSize: 11, color: mutedColor, fontFace: bodyFont.name, align: "left" });
    }
    slide.addText(`${slideNumber} / ${totalSlides}`, { x: MARGIN_IN, y: FOOTER_Y, w: CONTENT_WIDTH_IN, h: 0.3, fontSize: 11, color: mutedColor, fontFace: bodyFont.name, align: "right" });
  }

  function addInstitutionLogo(slide: PptxGenJS.Slide): void {
    if (institutionLogoDataUrl) {
      slide.addImage({ data: institutionLogoDataUrl, x: SLIDE_WIDTH_IN - 1.2, y: 0.15, w: 1.0, h: 0.4, sizing: { type: "contain", w: 1.0, h: 0.4 } });
    }
  }

  function renderCard(slide: PptxGenJS.Slide, x: number, y: number, w: number, h: number, text: string, options?: { fontSize?: number; color?: string; fontFace?: string; accentStripe?: boolean; stripeColor?: string }): void {
    const fontSize = options?.fontSize ?? 13;
    const color = options?.color ?? textColor;
    const fontFace = options?.fontFace ?? bodyFont.name;
    const stripeColor = options?.stripeColor ?? accentColor;
    const showStripe = options?.accentStripe ?? true;

    slide.addShape(pres.ShapeType.rect, { x, y, w, h, fill: { color: surfaceColor }, line: { color: surfaceBorderColor, width: 0.75 } });
    if (showStripe) {
      slide.addShape(pres.ShapeType.rect, { x, y, w: 0.15, h, fill: { color: stripeColor }, line: { color: "none" } });
    }
    slide.addText(text, { x: x + (showStripe ? 0.25 : 0.15), y: y + 0.1, w: w - (showStripe ? 0.35 : 0.25), h: h - 0.2, fontSize, color, fontFace, align: "left", valign: "top", lineSpacing: 1.4 });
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

  function getBulletFontSize(bulletCount: number): number {
    if (bulletCount <= 4) return 20;
    if (bulletCount <= 7) return 18;
    return 16;
  }

  function renderBulletCard(slide: PptxGenJS.Slide, x: number, y: number, w: number, h: number, bullets: string[], options?: { fontSize?: number; color?: string; fontFace?: string; stripeColor?: string }): void {
    const bulletCount = bullets.length;
    const fontSize = options?.fontSize ?? getBulletFontSize(bullets.length);
    const color = options?.color ?? textColor;
    const fontFace = options?.fontFace ?? bodyFont.name;
    const stripeColor = options?.stripeColor ?? accentColor;

    slide.addShape(pres.ShapeType.rect, { x, y, w, h, fill: { color: surfaceColor }, line: { color: surfaceBorderColor, width: 0.75 } });
    slide.addShape(pres.ShapeType.rect, { x, y, w: 0.12, h, fill: { color: accentColor }, line: { color: "none" } });

    let bulletY = y + 0.15;
    const bulletGap = 0.45;
    for (const bullet of bullets) {
      if (bulletY + 0.4 > y + h) break;
      slide.addText(`• ${bullet}`, { x: x + 0.25, y: bulletY, w: w - 0.35, h: 0.4, fontSize, color, fontFace, align: "left", lineSpacingMultiple: 1.25, paraSpaceAfter: 10 });
      bulletY += bulletGap;
    }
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

    if (!isCover) {
      // Header zone: single clean breadcrumb (no duplicate in footer)
      const breadcrumbText = `Slide ${index + 1} / ${deck.slides.length}`;
      pptxSlide.addText(breadcrumbText, { x: contentX, y: BREADCRUMB_Y, w: contentW, h: 0.25, fontSize: 11, color: mutedColor, fontFace: bodyFont.name, align: "left" });

      pptxSlide.addText(slide.title, { x: contentX, y: TITLE_Y, w: contentW, h: 0.65, fontSize: 28, bold: true, color: primaryColor, fontFace: headingFont.name, align: "left", valign: "bottom" });

      if (theme.headerStyle === "rule") {
        pptxSlide.addShape(pres.ShapeType.rect, { x: contentX, y: DIVIDER_RULE_Y, w: contentW * 0.18, h: 0.02, fill: { color: accentColor }, line: { color: "none" } });
      }
    }

    let currentY = CONTENT_ZONE_Y;

    if (slide.subtitle && !isCover) {
      pptxSlide.addText(slide.subtitle, { x: contentX, y: currentY, w: contentW, h: 0.7, fontSize: 15, color: mutedColor, fontFace: bodyFont.name, align: "left" });
      currentY += 0.6;
    }

    // Layout-specific content
    switch (slide.layout) {
      case "Title": {
        pptxSlide.addText(slide.title, { x: contentX, y: 2.0, w: contentW, h: 1.4, fontSize: 40, bold: true, color: primaryColor, fontFace: headingFont.name, align: "center", valign: "middle" });
        pptxSlide.addShape(pres.ShapeType.rect, { x: contentX + contentW * 0.25, y: 3.6, w: contentW * 0.5, h: 0.04, fill: { color: accentColor }, line: { color: "none" } });
        if (slide.subtitle) {
          pptxSlide.addText(slide.subtitle, { x: contentX + contentW * 0.15, y: 3.8, w: contentW * 0.7, h: 0.7, fontSize: 20, color: mutedColor, fontFace: bodyFont.name, align: "center", lineSpacing: 1.5 });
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
            pptxSlide.addShape(pres.ShapeType.rect, { x: cardX, y: cardY, w: cardW, h: cardH, fill: { color: surfaceColor }, line: { color: surfaceBorderColor, width: 0.75 } });
            pptxSlide.addShape(pres.ShapeType.rect, { x: cardX + 0.15, y: cardY + 0.15, w: 0.08, h: 0.08, fill: { color: accentColor }, line: { color: "none" } });
            pptxSlide.addText(`${i + 1}`, { x: cardX + 0.15, y: cardY + 0.15, w: 0.15, h: 0.15, fontSize: 12, bold: true, color: "#FFFFFF", fontFace: headingFont.name, align: "center" });
            pptxSlide.addText(bullet, { x: cardX + 0.25, y: cardY + 0.15, w: cardW - 0.4, h: cardH - 0.3, fontSize: 14, color: textColor, fontFace: bodyFont.name, align: "left", valign: "top", lineSpacing: 1.4 });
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
          pptxSlide.addShape(pres.ShapeType.rect, { x: contentX, y: itemY, w: 0.6, h: itemH, fill: { color: primaryColor }, line: { color: "none" } });
          pptxSlide.addText(`${i + 1}`, { x: contentX, y: itemY + 0.05, w: 0.6, h: itemH, fontSize: 22, bold: true, color: "#FFFFFF", fontFace: headingFont.name, align: "center", valign: "middle" });
          pptxSlide.addText(bullet, { x: contentX + 0.75, y: itemY + 0.08, w: contentW - 0.8, h: itemH - 0.1, fontSize: 20, bold: true, color: accentColor, fontFace: headingFont.name, align: "left", valign: "middle" });
        }
        break;
      }

      case "Definition":
      case "Summary":
      case "ExamQA": {
        const hasMermaid = slide.mermaidCode && mermaidPngDataUrls[slide.id];
        const hasImage = slideImages[slide.id] || slide.image;

        if (hasMermaid || hasImage) {
          const leftW = contentW * 0.55;
          const rightX = contentX + leftW + 0.25;
          const rightW = contentW - leftW - 0.25;
          const visualH = 4.8;

          if (slide.bullets.length > 0) {
            renderBulletCard(pptxSlide, contentX, currentY, leftW, Math.min(CONTENT_ZONE_BOTTOM - currentY - 0.2, visualH + 0.3), slide.bullets);
          }

          if (hasMermaid) {
            const mermaidPng = mermaidPngDataUrls[slide.id];
            if (mermaidPng) { pptxSlide.addImage({ data: mermaidPng, x: rightX, y: currentY, w: rightW, h: visualH, sizing: { type: "contain", w: rightW, h: visualH } }); }
          } else if (slideImages[slide.id]) {
            const img = slideImages[slide.id];
            pptxSlide.addImage({ data: `data:${img.contentType};base64,${img.base64}`, x: rightX, y: currentY, w: rightW, h: visualH, sizing: { type: "contain", w: rightW, h: visualH } });
          } else if (slide.image) {
            pptxSlide.addImage({ data: slide.image.url, x: rightX, y: currentY, w: rightW, h: visualH, sizing: { type: "contain", w: rightW, h: visualH } });
          }

          if (slide.equation) {
            pptxSlide.addText(slide.equation, { x: contentX, y: currentY + visualH + 0.3, w: contentW, h: 0.6, fontSize: 16, bold: true, color: primaryColor, fontFace: "Consolas, 'Courier New', monospace", align: "center" });
          }
        } else {
          if (slide.bullets.length > 0) {
            const mid = Math.ceil(slide.bullets.length / 2);
            const leftBullets = slide.bullets.slice(0, mid);
            const rightBullets = slide.bullets.slice(mid);
            const colW = (contentW - 0.3) / 2;
            const leftX = contentX;
            const rightX = contentX + colW + 0.3;
            const cardH = Math.min(4.5, CONTENT_ZONE_BOTTOM - currentY - 0.2);
            renderBulletCard(pptxSlide, leftX, currentY, colW, cardH, leftBullets);
            renderBulletCard(pptxSlide, rightX, currentY, colW, cardH, rightBullets);
          }
        }
        break;
      }

      case "ConceptDiagram": {
        const leftW = contentW * 0.55;
        const rightX = contentX + leftW + 0.25;
        const rightW = contentW - leftW - 0.25;
        const visualH = 4.8;

        if (slide.bullets.length > 0) {
          renderBulletCard(pptxSlide, contentX, currentY, leftW, Math.min(CONTENT_ZONE_BOTTOM - currentY - 0.2, visualH + 0.3), slide.bullets);
        }

        const mermaidPng = mermaidPngDataUrls[slide.id];
        if (mermaidPng) {
          pptxSlide.addImage({ data: mermaidPng, x: rightX, y: currentY, w: rightW, h: visualH, sizing: { type: "contain", w: rightW, h: visualH } });
        } else if (slideImages[slide.id]) {
          const img = slideImages[slide.id];
          pptxSlide.addImage({ data: `data:${img.contentType};base64,${img.base64}`, x: rightX, y: currentY, w: rightW, h: visualH, sizing: { type: "contain", w: rightW, h: visualH } });
        } else if (slide.image) {
          pptxSlide.addImage({ data: slide.image.url, x: rightX, y: currentY, w: rightW, h: visualH, sizing: { type: "contain", w: rightW, h: visualH } });
        }
        break;
      }

      case "WorkedExample": {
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

        const mermaidPng = mermaidPngDataUrls[slide.id];
        if (mermaidPng) {
          pptxSlide.addImage({ data: mermaidPng, x: rightX, y: CONTENT_ZONE_Y, w: rightW, h: 4.8, sizing: { type: "contain", w: rightW, h: 4.8 } });
        } else if (slideImages[slide.id]) {
          const img = slideImages[slide.id];
          pptxSlide.addImage({ data: `data:${img.contentType};base64,${img.base64}`, x: rightX, y: CONTENT_ZONE_Y, w: rightW, h: 4.8, sizing: { type: "contain", w: rightW, h: 4.8 } });
        } else if (slide.image) {
          pptxSlide.addImage({ data: slide.image.url, x: rightX, y: CONTENT_ZONE_Y, w: rightW, h: 4.8, sizing: { type: "contain", w: rightW, h: 4.8 } });
        }
        break;
      }

      case "ComparisonTable": {
        if (slide.table) {
          const { headers, rows = [] } = slide.table;
          const tableY = Math.max(currentY, CONTENT_ZONE_Y);
          const colCount = headers.length;
          const colWeights = headers.length === 2 ? [3.6, 8.43] : headers.length === 3 ? [2.8, 5.43, 3.8] : Array(headers.length).fill(12 / headers.length);
          const totalWeight = colWeights.reduce((a, b) => a + b, 0);
          const colW = colWeights.map(w => (w / colWeights.reduce((a, b) => a + b, 0)) * contentW);

          const headerBorder: [PptxGenJS.BorderProps, PptxGenJS.BorderProps, PptxGenJS.BorderProps, PptxGenJS.BorderProps] = [
            { type: "solid", color: primaryColor, pt: 1 }, { type: "solid", color: primaryColor, pt: 1 }, { type: "solid", color: primaryColor, pt: 1 }, { type: "solid", color: primaryColor, pt: 1 }
          ];
          const cellBorder: [PptxGenJS.BorderProps, PptxGenJS.BorderProps, PptxGenJS.BorderProps, PptxGenJS.BorderProps] = [
            { type: "solid", color: "D1D5DB", pt: 0.75 }, { type: "solid", color: "D1D5DB", pt: 0.75 }, { type: "solid", color: "D1D5DB", pt: 0.75 }, { type: "solid", color: "D1D5DB", pt: 0.75 }
          ];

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
        const colW = (contentW - 0.3) / 2;
        const leftX = contentX;
        const rightX = contentX + colW + 0.3;
        const cardH = Math.min(5.0, CONTENT_ZONE_BOTTOM - currentY - 0.2);
        renderBulletCard(pptxSlide, leftX, currentY, colW, cardH, leftBullets);
        renderBulletCard(pptxSlide, rightX, currentY, colW, cardH, rightBullets);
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

    addFooter(pptxSlide, index + 1, deck.slides.length);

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