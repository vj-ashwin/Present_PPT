// @vitest-environment jsdom
import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { buildPptxBuffer } from "@/lib/export/pptx";
import { BUILTIN_SLIDE_THEMES } from "@/lib/design/slide-themes";
import { STOCK_OFFICE_WARNING, parsePptxTheme } from "@/lib/design/pptx-theme";
import type { SlideDeck } from "@/lib/validation/slide-schema";

function toLab(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const channels = [0, 2, 4].map((i) => {
    const value = parseInt(clean.slice(i, i + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
  });
  const [r, g, b] = channels as [number, number, number];
  const x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
  const y = r * 0.2126 + g * 0.7152 + b * 0.0722;
  const z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

function deltaE(first: string, second: string): number {
  const a = toLab(first.startsWith("#") ? first : `#${first}`);
  const b = toLab(second.startsWith("#") ? second : `#${second}`);
  return Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);
}

const firstFamily = (stack: string) => stack.split(",")[0].trim().replace(/^["']|["']$/g, "");

function makeDeck(): SlideDeck {
  const slide = (id: string, order: number, layout: string, extra: Record<string, unknown> = {}) => ({
    id,
    order,
    layout,
    title: `Slide ${order + 1} title`,
    bullets: ["First point about the topic", "Second point about the topic", "Third point"],
    citations: [],
    estimatedMinutes: 3,
    ...extra,
  });
  return {
    deckId: "d",
    outlineId: "o",
    title: "Round trip deck",
    slides: [
      slide("s1", 0, "Title", { subtitle: "A subtitle" }),
      slide("s2", 1, "Definition"),
      slide("s3", 2, "Summary"),
      slide("s4", 3, "Agenda"),
      slide("s5", 4, "Definition"),
    ],
  } as unknown as SlideDeck;
}

const NS_P = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

function themeXml(name: string, accent1: string, dk2 = "44546A") {
  return `<?xml version="1.0"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="${name}"><a:themeElements><a:clrScheme name="x"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="${dk2}"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="${accent1}"/></a:accent1></a:clrScheme><a:fontScheme name="f"><a:majorFont><a:latin typeface="Calibri Light"/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`;
}

async function minimalPptx(options: {
  masterThemeTarget: string;
  themes: Record<string, string>;
  slideXml?: string;
}): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    "ppt/presentation.xml",
    `<?xml version="1.0"?><p:presentation ${NS_P}><p:sldMasterIdLst><p:sldMasterId id="1" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`,
  );
  zip.file(
    "ppt/_rels/presentation.xml.rels",
    `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/slideMaster" Target="slideMasters/slideMaster1.xml"/><Relationship Id="rId2" Type="${REL}/slide" Target="slides/slide1.xml"/></Relationships>`,
  );
  zip.file("ppt/slideMasters/slideMaster1.xml", `<?xml version="1.0"?><p:sldMaster ${NS_P}><p:cSld><p:spTree/></p:cSld></p:sldMaster>`);
  zip.file(
    "ppt/slideMasters/_rels/slideMaster1.xml.rels",
    `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/theme" Target="${options.masterThemeTarget}"/></Relationships>`,
  );
  for (const [path, xml] of Object.entries(options.themes)) zip.file(path, xml);
  zip.file(
    "ppt/slides/slide1.xml",
    options.slideXml ??
      `<?xml version="1.0"?><p:sld ${NS_P}><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:rPr sz="2800"/><a:t>Plain title</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
  );
  return zip.generateAsync({ type: "uint8array" });
}

describe("parsePptxTheme", () => {
  it.each(BUILTIN_SLIDE_THEMES.map((theme) => [theme.name, theme] as const))(
    "recovers %s from a deck exported by this app",
    async (_name, theme) => {
      const buffer = await buildPptxBuffer({ deck: makeDeck(), theme });
      const result = await parsePptxTheme(new Uint8Array(buffer), "Exported Deck.pptx");

      expect(result.warning).toBeNull();
      const imported = result.theme;
      expect(imported).not.toBeNull();
      expect(deltaE(imported!.background, theme.background)).toBeLessThanOrEqual(5);
      expect(deltaE(imported!.primary, theme.primary)).toBeLessThanOrEqual(5);
      expect(deltaE(imported!.accent, theme.accent)).toBeLessThanOrEqual(5);
      expect(firstFamily(imported!.headingFont)).toBe(firstFamily(theme.headingFont));
      expect(firstFamily(imported!.bodyFont)).toBe(firstFamily(theme.bodyFont));
      expect(imported!.headerStyle).toBe(theme.headerStyle);
      expect(imported!.name).toBe("Exported Deck theme");
    },
  );

  it("warns and applies nothing for the stock Office theme", async () => {
    const data = await minimalPptx({
      masterThemeTarget: "../theme/theme1.xml",
      themes: { "ppt/theme/theme1.xml": themeXml("Office Theme", "4472C4") },
    });
    const result = await parsePptxTheme(data, "plain.pptx");
    expect(result.theme).toBeNull();
    expect(result.warning).toBe(STOCK_OFFICE_WARNING);
  });

  it("follows the master relationship instead of sorting theme files", async () => {
    const data = await minimalPptx({
      masterThemeTarget: "../theme/theme2.xml",
      themes: {
        "ppt/theme/theme2.xml": themeXml("Campus Teal", "0A8F6E", "123B33"),
        "ppt/theme/theme10.xml": themeXml("Office Theme", "4472C4"),
      },
    });
    const result = await parsePptxTheme(data, "campus.pptx");
    expect(result.origin).toBe("scheme");
    expect(result.theme?.name).toBe("Campus Teal");
    expect(deltaE(result.theme!.accent, "#0a8f6e")).toBeLessThanOrEqual(5);
  });

  it("reads colours from the slides when the scheme is stock", async () => {
    const slideXml = `<?xml version="1.0"?><p:sld ${NS_P}><p:cSld><p:spTree>
      <p:sp><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="12192000" cy="6858000"/></a:xfrm><a:solidFill><a:srgbClr val="FFF8EE"/></a:solidFill></p:spPr></p:sp>
      <p:sp><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="12192000" cy="60000"/></a:xfrm><a:solidFill><a:srgbClr val="7C2D12"/></a:solidFill></p:spPr></p:sp>
      <p:sp><p:spPr><a:xfrm><a:off x="1000000" y="3000000"/><a:ext cx="200000" cy="900000"/></a:xfrm><a:solidFill><a:srgbClr val="B45309"/></a:solidFill></p:spPr></p:sp>
      <p:sp><p:txBody><a:p><a:r><a:rPr sz="4000"><a:solidFill><a:srgbClr val="7C2D12"/></a:solidFill><a:latin typeface="Cambria"/></a:rPr><a:t>Heading</a:t></a:r></a:p></p:txBody></p:sp>
      <p:sp><p:txBody><a:p><a:r><a:rPr sz="1800"><a:solidFill><a:srgbClr val="3B2A20"/></a:solidFill><a:latin typeface="Segoe UI"/></a:rPr><a:t>Body text goes here</a:t></a:r></a:p></p:txBody></p:sp>
    </p:spTree></p:cSld></p:sld>`;
    const data = await minimalPptx({
      masterThemeTarget: "../theme/theme1.xml",
      themes: { "ppt/theme/theme1.xml": themeXml("Office Theme", "4472C4") },
      slideXml,
    });
    const { theme } = await parsePptxTheme(data, "warm.pptx");
    expect(theme?.background).toBe("#fff8ee");
    expect(theme?.primary).toBe("#7c2d12");
    expect(theme?.accent).toBe("#b45309");
    expect(theme?.headerStyle).toBe("bar");
    expect(firstFamily(theme!.headingFont)).toBe("Cambria");
    expect(firstFamily(theme!.bodyFont)).toBe("Segoe UI");
  });

  it("rejects a corrupt zip", async () => {
    await expect(parsePptxTheme(new Uint8Array([1, 2, 3, 4, 5]), "bad.pptx")).rejects.toThrow(
      /not a readable/i,
    );
  });

  it("rejects a package with no theme", async () => {
    const zip = new JSZip();
    zip.file("ppt/presentation.xml", `<?xml version="1.0"?><p:presentation ${NS_P}/>`);
    const data = await zip.generateAsync({ type: "uint8array" });
    await expect(parsePptxTheme(data, "none.pptx")).rejects.toThrow(/No PowerPoint theme/i);
  });
});
