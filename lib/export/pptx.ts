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

const SLIDE_WIDTH_IN = 13.333; // 16:9 widescreen
const SLIDE_HEIGHT_IN = 7.5;
const MARGIN_IN = 0.6;
const CONTENT_WIDTH_IN = SLIDE_WIDTH_IN - 2 * MARGIN_IN;
const CONTENT_HEIGHT_IN = SLIDE_HEIGHT_IN - 2 * MARGIN_IN;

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

/**
 * Builds a PPTX buffer from a slide deck using the active theme.
 */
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

  // Helper: add background rectangle
  function addBackground(slide: PptxGenJS.Slide) {
    slide.addShape(pres.ShapeType.rect, {
      x: 0,
      y: 0,
      w: SLIDE_WIDTH_IN,
      h: SLIDE_HEIGHT_IN,
      fill: { color: bgColor },
      line: { color: "none" },
    });
  }

  // Helper: add header accent bar (theme.headerStyle === "bar")
  function addHeaderBar(slide: PptxGenJS.Slide) {
    slide.addShape(pres.ShapeType.rect, {
      x: 0,
      y: 0,
      w: SLIDE_WIDTH_IN,
      h: 0.08,
      fill: { color: primaryColor },
      line: { color: "none" },
    });
    slide.addShape(pres.ShapeType.rect, {
      x: 0,
      y: 0.08,
      w: SLIDE_WIDTH_IN,
      h: 0.025,
      fill: { color: accentColor },
      line: { color: "none" },
    });
  }

  // Helper: add side accent bar (theme.headerStyle === "side")
  function addSideBar(slide: PptxGenJS.Slide) {
    slide.addShape(pres.ShapeType.rect, {
      x: 0,
      y: 0,
      w: 0.06,
      h: SLIDE_HEIGHT_IN,
      fill: { color: primaryColor },
      line: { color: "none" },
    });
  }

  // Helper: add footer with slide number, theme name, institution
  function addFooter(slide: PptxGenJS.Slide, slideNumber: number, totalSlides: number) {
    const footerText = `${institutionName ?? ""}${institutionName ? " · " : ""}${theme.name} · Slide ${slideNumber} / ${totalSlides}`;
    slide.addText(footerText, {
      x: MARGIN_IN,
      y: SLIDE_HEIGHT_IN - 0.38,
      w: CONTENT_WIDTH_IN,
      h: 0.3,
      fontSize: 8,
      color: mutedColor,
      fontFace: bodyFont.name,
      align: "left",
    });
  }

  // Helper: add institution logo if provided
  function addInstitutionLogo(slide: PptxGenJS.Slide) {
    if (institutionLogoDataUrl) {
      slide.addImage({
        data: institutionLogoDataUrl,
        x: SLIDE_WIDTH_IN - 1.2,
        y: 0.15,
        w: 1.0,
        h: 0.4,
        sizing: { type: "contain", w: 1.0, h: 0.4 },
      });
    }
  }

  for (let index = 0; index < deck.slides.length; index += 1) {
    const slide = deck.slides[index];
    const pptxSlide = pres.addSlide();

    addBackground(pptxSlide);

    switch (theme.headerStyle) {
      case "bar":
        addHeaderBar(pptxSlide);
        break;
      case "side":
        addSideBar(pptxSlide);
        break;
      case "rule":
        // rule is drawn after title
        break;
    }

    addInstitutionLogo(pptxSlide);

    const contentX = MARGIN_IN + (theme.headerStyle === "side" ? 0.12 : 0);
    const contentW = CONTENT_WIDTH_IN - (theme.headerStyle === "side" ? 0.12 : 0);

    // --- TITLE ---
    const titleY = theme.headerStyle === "bar" ? 0.18 : 0.12;
    pptxSlide.addText(slide.title, {
      x: contentX,
      y: titleY,
      w: contentW,
      h: 1.0,
      fontSize: slide.layout === "Title" ? 44 : 32,
      bold: true,
      color: primaryColor,
      fontFace: headingFont.name,
      align: "left",
    });

    if (theme.headerStyle === "rule") {
      pptxSlide.addShape(pres.ShapeType.rect, {
        x: contentX,
        y: titleY + 0.95,
        w: contentW * 0.18,
        h: 0.02,
        fill: { color: accentColor },
        line: { color: "none" },
      });
    }

    let currentY = titleY + (slide.layout === "Title" ? 1.3 : 1.0);

    // --- SUBTITLE ---
    if (slide.subtitle) {
      pptxSlide.addText(slide.subtitle, {
        x: contentX,
        y: currentY,
        w: contentW,
        h: 0.8,
        fontSize: 18,
        color: mutedColor,
        fontFace: bodyFont.name,
        align: "left",
      });
      currentY += 0.7;
    }

    // --- LAYOUT-SPECIFIC CONTENT ---
    const bulletFontSize = 16;
    const bulletLineSpacing = 1.3;
    const bulletIndent = 0.3;
    const bulletGap = 0.35;

    switch (slide.layout) {
      case "Title": {
        // Title layout only has title + subtitle, already rendered
        break;
      }

      case "Agenda": {
        for (let i = 0; i < slide.bullets.length; i += 1) {
          const bullet = slide.bullets[i];
          pptxSlide.addText(`${String(i + 1).padStart(2, "0")}  ${bullet}`, {
            x: contentX,
            y: currentY,
            w: contentW,
            h: 0.55,
            fontSize: 18,
            bold: true,
            color: accentColor,
            fontFace: headingFont.name,
            align: "left",
          });
          currentY += 0.55;
        }
        break;
      }

      case "Definition": {
        if (slide.bullets.length > 0) {
          for (const bullet of slide.bullets) {
            pptxSlide.addText(bullet, {
              x: contentX + bulletIndent,
              y: currentY,
              w: contentW - bulletIndent,
              h: 0.5,
              fontSize: bulletFontSize,
              color: textColor,
              fontFace: bodyFont.name,
              align: "left",
            });
            currentY += bulletGap;
          }
        }
        break;
      }

      case "ConceptDiagram": {
        // Left column: bullets
        const leftW = contentW * 0.55;
        const rightX = contentX + leftW + 0.25;
        const rightW = contentW - leftW - 0.25;

        if (slide.bullets.length > 0) {
          for (const bullet of slide.bullets) {
            pptxSlide.addText(`• ${bullet}`, {
              x: contentX,
              y: currentY,
              w: leftW,
              h: 0.5,
              fontSize: bulletFontSize,
              color: textColor,
              fontFace: bodyFont.name,
              align: "left",
            });
            currentY += bulletGap;
          }
        }

        // Right column: Mermaid diagram or image
        const mermaidPng = mermaidPngDataUrls[slide.id];
        if (mermaidPng) {
          pptxSlide.addImage({
            data: mermaidPng,
            x: rightX,
            y: titleY + 0.5,
            w: rightW,
            h: rightW * 0.75, // 4:3-ish, will be contained
            sizing: { type: "contain", w: rightW, h: CONTENT_HEIGHT_IN - 1.5 },
          });
        } else if (slideImages[slide.id]) {
          // Use fetched slide image
          const img = slideImages[slide.id];
          pptxSlide.addImage({
            data: `data:${img.contentType};base64,${img.base64}`,
            x: rightX,
            y: titleY + 0.5,
            w: rightW,
            h: rightW * 0.75,
            sizing: { type: "contain", w: rightW, h: CONTENT_HEIGHT_IN - 1.5 },
          });
        } else if (slide.image) {
          // Fallback: try direct URL (may not work in all environments)
          pptxSlide.addImage({
            data: slide.image.url,
            x: rightX,
            y: titleY + 0.5,
            w: rightW,
            h: rightW * 0.75,
            sizing: { type: "contain", w: rightW, h: CONTENT_HEIGHT_IN - 1.5 },
          });
        }
        break;
      }

      case "WorkedExample": {
        if (slide.equation) {
          pptxSlide.addText(slide.equation, {
            x: contentX,
            y: currentY,
            w: contentW,
            h: 0.7,
            fontSize: 18,
            bold: true,
            color: primaryColor,
            fontFace: "Consolas, 'Courier New', monospace",
            align: "left",
          });
          currentY += 0.8;
        }
        if (slide.bullets.length > 0) {
          for (const bullet of slide.bullets) {
            pptxSlide.addText(`• ${bullet}`, {
              x: contentX + bulletIndent,
              y: currentY,
              w: contentW - bulletIndent,
              h: 0.5,
              fontSize: bulletFontSize,
              color: textColor,
              fontFace: bodyFont.name,
              align: "left",
            });
            currentY += bulletGap;
          }
        }
        break;
      }

      case "ComparisonTable": {
        if (slide.table) {
          const { headers, rows = [] } = slide.table;
          const colCount = headers.length;
          // Use tuples of exactly 4 BorderProps (top, right, bottom, left)
          const headerBorder: [PptxGenJS.BorderProps, PptxGenJS.BorderProps, PptxGenJS.BorderProps, PptxGenJS.BorderProps] = [
            { type: "solid", color: primaryColor, pt: 1 },
            { type: "solid", color: primaryColor, pt: 1 },
            { type: "solid", color: primaryColor, pt: 1 },
            { type: "solid", color: primaryColor, pt: 1 },
          ];
          const cellBorder: [PptxGenJS.BorderProps, PptxGenJS.BorderProps, PptxGenJS.BorderProps, PptxGenJS.BorderProps] = [
            { type: "solid", color: accentColor, pt: 0.75 },
            { type: "solid", color: accentColor, pt: 0.75 },
            { type: "solid", color: accentColor, pt: 0.75 },
            { type: "solid", color: accentColor, pt: 0.75 },
          ];
          const tableData = [
            headers.map((header) => ({
              text: header,
              options: {
                fontSize: 13,
                bold: true,
                color: bgColor,
                fill: { color: primaryColor },
                fontFace: headingFont.name,
                align: "center" as const,
                valign: "middle" as const,
                border: headerBorder,
              },
            })),
            ...rows.map((row) =>
              row.map((cell) => ({
                text: cell,
                options: {
                  fontSize: 12,
                  color: textColor,
                  fontFace: bodyFont.name,
                  align: "left" as const,
                  valign: "middle" as const,
                  border: cellBorder,
                  fill: { color: "transparent" },
                },
              })),
            ),
          ];

          // Use addTable for proper table rendering
          pptxSlide.addTable(tableData, {
            x: contentX,
            y: currentY,
            w: contentW,
            colW: Array(colCount).fill(contentW / colCount),
            rowH: 0.45,
            fontFace: bodyFont.name,
          });

          // Note: PptxGenJS doesn't easily support alternating row colors with addTable
          // This is a simplified version. For production, you'd iterate and style rows individually.

          currentY += (rows.length + 1) * 0.45 + 0.3;
        } else if (slide.bullets.length > 0) {
          for (const bullet of slide.bullets) {
            pptxSlide.addText(`• ${bullet}`, {
              x: contentX + bulletIndent,
              y: currentY,
              w: contentW - bulletIndent,
              h: 0.5,
              fontSize: bulletFontSize,
              color: textColor,
              fontFace: bodyFont.name,
              align: "left",
            });
            currentY += bulletGap;
          }
        }
        break;
      }

      case "TwoColumn": {
        const bullets = slide.bullets ?? [];
        const leftItems = slide.leftColumn?.filter((i) => i.trim()) ?? [];
        const rightItems = slide.rightColumn?.filter((i) => i.trim()) ?? [];
        const half = Math.ceil(bullets.length / 2);
        const leftBullets = leftItems.length > 0 ? leftItems : bullets.slice(0, half);
        const rightBullets = rightItems.length > 0 ? rightItems : bullets.slice(half);

        const colW = (contentW - 0.3) / 2;
        const leftX = contentX;
        const rightX = contentX + colW + 0.3;

        let leftY = currentY;
        for (const bullet of leftBullets) {
          pptxSlide.addText(`• ${bullet}`, {
            x: leftX,
            y: leftY,
            w: colW,
            h: 0.5,
            fontSize: bulletFontSize,
            color: textColor,
            fontFace: bodyFont.name,
            align: "left",
          });
          leftY += bulletGap;
        }

        let rightY = currentY;
        for (const bullet of rightBullets) {
          pptxSlide.addText(`• ${bullet}`, {
            x: rightX,
            y: rightY,
            w: colW,
            h: 0.5,
            fontSize: bulletFontSize,
            color: textColor,
            fontFace: bodyFont.name,
            align: "left",
          });
          rightY += bulletGap;
        }

        currentY = Math.max(leftY, rightY) + 0.3;
        break;
      }

      case "Summary":
      case "ExamQA": {
        if (slide.bullets.length > 0) {
          for (const bullet of slide.bullets) {
            pptxSlide.addText(`• ${bullet}`, {
              x: contentX + bulletIndent,
              y: currentY,
              w: contentW - bulletIndent,
              h: 0.5,
              fontSize: bulletFontSize,
              color: textColor,
              fontFace: bodyFont.name,
              align: "left",
            });
            currentY += bulletGap;
          }
        }
        break;
      }

      default: {
        if (slide.bullets.length > 0) {
          for (const bullet of slide.bullets) {
            pptxSlide.addText(`• ${bullet}`, {
              x: contentX + bulletIndent,
              y: currentY,
              w: contentW - bulletIndent,
              h: 0.5,
              fontSize: bulletFontSize,
              color: textColor,
              fontFace: bodyFont.name,
              align: "left",
            });
            currentY += bulletGap;
          }
        }
      }
    }

    // --- IMAGES (non-ConceptDiagram layouts) ---
    if (slide.image && slide.layout !== "ConceptDiagram") {
      if (slideImages[slide.id]) {
        const img = slideImages[slide.id];
        pptxSlide.addImage({
          data: `data:${img.contentType};base64,${img.base64}`,
          x: contentX,
          y: currentY,
          w: contentW * 0.5,
          h: contentW * 0.5 * 0.75,
          sizing: { type: "contain", w: contentW * 0.5, h: contentW * 0.5 * 0.75 },
        });
      } else if (slide.image) {
        // Fallback: try direct URL
        pptxSlide.addImage({
          data: slide.image.url,
          x: contentX,
          y: currentY,
          w: contentW * 0.5,
          h: contentW * 0.5 * 0.75,
          sizing: { type: "contain", w: contentW * 0.5, h: contentW * 0.5 * 0.75 },
        });
      }
      currentY += contentW * 0.5 * 0.75 + 0.3;
    }

    // --- FOOTER ---
    addFooter(pptxSlide, index + 1, deck.slides.length);

    // --- SPEAKER NOTES ---
    const citationText = formatAllCitations(slide.citations);
    const notesParts: string[] = [];
    if (slide.speakerNotes) notesParts.push(slide.speakerNotes);
    if (citationText) notesParts.push(citationText);
    if (notesParts.length > 0) {
      pptxSlide.addNotes(notesParts.join("\n\n"));
    }
  }

  // Generate buffer
  const buffer = await pres.write({ outputType: "nodebuffer" }) as Buffer;
  return buffer;
}
