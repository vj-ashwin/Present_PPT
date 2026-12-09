import JSZip from "jszip";
import {
  SlideThemeSchema,
  type SlideTheme,
  type ThemeHeaderStyle,
} from "@/lib/validation/theme-schema";
import { CUSTOM_SLIDE_THEME_ID } from "./slide-themes";

const DRAWING_NS =
  "http://schemas.openxmlformats.org/drawingml/2006/main";
const PRESENTATION_NS =
  "http://schemas.openxmlformats.org/presentationml/2006/main";

const FALLBACK_HEADING_FONT =
  'Georgia, "Times New Roman", serif';
const FALLBACK_BODY_FONT =
  '"Segoe UI", -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';

type ColorScheme = Record<string, string>;

function normalizeHex(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return null;
  return `#${cleaned.toLowerCase()}`;
}

function parseXml(xml: string): Document | null {
  if (typeof DOMParser === "undefined") return null;
  const document = new DOMParser().parseFromString(xml, "application/xml");
  if (document.querySelector("parsererror")) return null;
  return document;
}

function readScheme(scene: Document): ColorScheme {
  const scheme: ColorScheme = {};
  const colorScheme = scene.getElementsByTagNameNS(DRAWING_NS, "clrScheme")[0];
  if (!colorScheme) return scheme;

  for (const child of Array.from(colorScheme.children)) {
    const name = child.localName;
    const color = readColorElement(child, scheme);
    if (name && color) scheme[name] = color;
  }

  return scheme;
}

function schemeColor(
  scheme: ColorScheme,
  name: string | null | undefined,
): string | null {
  if (!name) return null;

  const aliases: Record<string, string> = {
    tx1: "dk1",
    bg1: "lt1",
    tx2: "dk2",
    bg2: "lt2",
  };

  return scheme[aliases[name] ?? name] ?? null;
}

/**
 * Reads the first concrete color inside a DrawingML container. `schemeClr`
 * values are resolved against the theme's color scheme.
 */
function readColorElement(
  container: Element,
  scheme: ColorScheme,
): string | null {
  const srgb = container.getElementsByTagNameNS(DRAWING_NS, "srgbClr")[0];
  const srgbValue = normalizeHex(srgb?.getAttribute("val"));
  if (srgbValue) return srgbValue;

  const sys = container.getElementsByTagNameNS(DRAWING_NS, "sysClr")[0];
  const sysValue =
    normalizeHex(sys?.getAttribute("lastClr")) ??
    (sys?.getAttribute("val") === "window"
      ? "#ffffff"
      : sys?.getAttribute("val") === "windowText"
        ? "#000000"
        : null);
  if (sysValue) return sysValue;

  const schemeElement = container.getElementsByTagNameNS(
    DRAWING_NS,
    "schemeClr",
  )[0];
  return schemeColor(scheme, schemeElement?.getAttribute("val"));
}

function readFontName(container: Element): string | null {
  const latin = container.getElementsByTagNameNS(DRAWING_NS, "latin")[0];
  const typeface = latin?.getAttribute("typeface")?.trim();
  if (!typeface || typeface.startsWith("+")) return null;
  return typeface;
}

function fontStack(typeface: string | null, fallback: string): string {
  if (!typeface) return fallback;
  return `"${typeface.replace(/"/g, "")}", ${fallback}`;
}

function hexToRgb(hex: string): [number, number, number] {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

function rgbToHex(rgb: [number, number, number]): string {
  return `#${rgb
    .map((channel) =>
      Math.max(0, Math.min(255, Math.round(channel)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

function mix(first: string, second: string, weight: number): string {
  const a = hexToRgb(first);
  const b = hexToRgb(second);
  return rgbToHex([
    a[0] + (b[0] - a[0]) * weight,
    a[1] + (b[1] - a[1]) * weight,
    a[2] + (b[2] - a[2]) * weight,
  ]);
}

function luminance(hex: string): number {
  const [red, green, blue] = hexToRgb(hex).map((channel) => {
    const value = channel / 255;
    return value <= 0.03928
      ? value / 12.92
      : Math.pow((value + 0.055) / 1.055, 2.4);
  }) as [number, number, number];

  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(first: string, second: string): number {
  const firstLuminance = luminance(first);
  const secondLuminance = luminance(second);
  const lighter = Math.max(firstLuminance, secondLuminance);
  const darker = Math.min(firstLuminance, secondLuminance);
  return (lighter + 0.05) / (darker + 0.05);
}

function bestContrast(background: string, candidates: string[]): string {
  let best = candidates[0] ?? "#111827";
  let bestRatio = contrast(background, best);

  for (const candidate of candidates.slice(1)) {
    const ratio = contrast(background, candidate);
    if (ratio > bestRatio) {
      best = candidate;
      bestRatio = ratio;
    }
  }

  return best;
}

function readableAccent(color: string, background: string, text: string): string {
  if (contrast(color, background) >= 2.2) return color;
  return contrast(text, background) >= 2.2 ? text : bestContrast(background, [color, text]);
}

/**
 * Reads `ppt/theme/theme1.xml` and the first slide master to recover a usable
 * palette and font pairing from an existing PowerPoint template.
 */
export function parsePptxThemeXml(
  themeXml: string,
  masterXml: string | null,
  name: string,
): SlideTheme {
  const themeDocument = parseXml(themeXml);
  if (!themeDocument) {
    throw new Error("The .pptx theme XML could not be read.");
  }

  const scheme = readScheme(themeDocument);
  const themeElement =
    themeDocument.getElementsByTagNameNS(DRAWING_NS, "theme")[0] ??
    themeDocument.documentElement;

  const majorFont = readFontName(
    themeDocument.getElementsByTagNameNS(DRAWING_NS, "majorFont")[0] ??
      themeElement,
  );
  const minorFont = readFontName(
    themeDocument.getElementsByTagNameNS(DRAWING_NS, "minorFont")[0] ??
      themeElement,
  );

  const masterDocument = masterXml ? parseXml(masterXml) : null;

  const backgroundElement = masterDocument
    ? masterDocument.getElementsByTagNameNS(PRESENTATION_NS, "bg")[0]
    : undefined;
  const background =
    (backgroundElement ? readColorElement(backgroundElement, scheme) : null) ??
    schemeColor(scheme, "lt1") ??
    "#ffffff";

  const titleStyle = masterDocument
    ? masterDocument.getElementsByTagNameNS(PRESENTATION_NS, "titleStyle")[0]
    : undefined;
  const bodyStyle = masterDocument
    ? masterDocument.getElementsByTagNameNS(PRESENTATION_NS, "bodyStyle")[0]
    : undefined;

  const titleColor =
    (titleStyle ? readColorElement(titleStyle, scheme) : null) ??
    schemeColor(scheme, "dk2") ??
    schemeColor(scheme, "dk1") ??
    "#1f2937";
  const bodyColor =
    (bodyStyle ? readColorElement(bodyStyle, scheme) : null) ??
    schemeColor(scheme, "dk1") ??
    "#1f2937";
  const accent =
    schemeColor(scheme, "accent1") ??
    schemeColor(scheme, "accent2") ??
    titleColor;

  const text = bestContrast(background, [
    bodyColor,
    titleColor,
    schemeColor(scheme, "dk1") ?? "#111827",
    schemeColor(scheme, "lt1") ?? "#ffffff",
  ]);
  const primary = readableAccent(titleColor, background, text);
  const accentColor = readableAccent(accent, background, text);
  const surface = mix(background, text, 0.07);
  const muted = mix(text, background, 0.4);

  const themeName =
    themeElement?.getAttribute("name")?.trim() ||
    name.replace(/\.pptx$/i, "").trim() ||
    "Imported theme";

  const headerStyle: ThemeHeaderStyle = "bar";

  return SlideThemeSchema.parse({
    id: CUSTOM_SLIDE_THEME_ID,
    name: themeName.slice(0, 80),
    source: "custom",
    background,
    surface,
    primary,
    accent: accentColor,
    text,
    muted,
    headingFont: fontStack(majorFont, FALLBACK_HEADING_FONT),
    bodyFont: fontStack(minorFont, FALLBACK_BODY_FONT),
    headerStyle,
  });
}

export async function parsePptxTheme(
  data: ArrayBuffer | Uint8Array,
  fileName: string,
): Promise<SlideTheme> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.byteLength === 0) {
    throw new Error("The .pptx theme file is empty.");
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new Error("This file is not a readable .pptx package.");
  }

  const themeNames = Object.keys(zip.files)
    .filter((path) => /^ppt\/theme\/theme\d+\.xml$/.test(path))
    .sort();

  const themeName = themeNames[0];
  if (!themeName) {
    throw new Error(
      "No PowerPoint theme was found in this file. Choose a .pptx file that contains a theme.",
    );
  }

  const themeFile = zip.file(themeName);
  if (!themeFile) {
    throw new Error("The PowerPoint theme could not be read.");
  }

  const masterNames = Object.keys(zip.files)
    .filter((path) => /^ppt\/slideMasters\/slideMaster\d+\.xml$/.test(path))
    .sort();

  const masterName = masterNames[0];
  const masterFile = masterName ? zip.file(masterName) : null;

  const themeXml = await themeFile.async("string");
  const masterXml = masterFile ? await masterFile.async("string") : null;

  return parsePptxThemeXml(themeXml, masterXml, fileName);
}

export async function extractPptxTheme(file: File): Promise<SlideTheme> {
  return parsePptxTheme(await file.arrayBuffer(), file.name);
}
