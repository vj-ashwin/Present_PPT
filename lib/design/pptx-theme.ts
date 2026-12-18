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

export interface PptxThemeImport {
  /** Null when nothing custom was found; the caller must not apply a theme. */
  theme: SlideTheme | null;
  warning: string | null;
  origin: "scheme" | "slides" | "none";
}

export const STOCK_OFFICE_WARNING =
  "This file uses the default Office theme; no custom colours were found.";

const STOCK_ACCENT1 = new Set(["4472c4", "4f81bd", "5b9bd5", "156082", "0f6fc6"]);
const DEFAULT_SLIDE_EMU = { w: 12192000, h: 6858000 };
const MAX_SAMPLED_SLIDES = 5;
const GENERIC_NAMES = new Set(["office theme", "office"]);

function fileBaseName(fileName: string): string {
  return fileName.replace(/\.pptx$/i, "").trim() || "Imported";
}

function readSchemeTheme(
  themeXml: string,
  masterXml: string | null,
  background: string | null,
): { theme: SlideTheme; stock: boolean; declaredName: string } {
  const themeDocument = parseXml(themeXml);
  if (!themeDocument) {
    throw new Error("The .pptx theme XML could not be read.");
  }

  const scheme = readScheme(themeDocument);
  const themeElement =
    themeDocument.getElementsByTagNameNS(DRAWING_NS, "theme")[0] ??
    themeDocument.documentElement;
  const declaredName = themeElement?.getAttribute("name")?.trim() ?? "";

  const majorFont = readFontName(
    themeDocument.getElementsByTagNameNS(DRAWING_NS, "majorFont")[0] ??
      themeElement,
  );
  const minorFont = readFontName(
    themeDocument.getElementsByTagNameNS(DRAWING_NS, "minorFont")[0] ??
      themeElement,
  );

  const masterDocument = masterXml ? parseXml(masterXml) : null;
  const masterBackground = masterDocument?.getElementsByTagNameNS(
    PRESENTATION_NS,
    "bg",
  )[0];
  const resolvedBackground =
    background ??
    (masterBackground ? readColorElement(masterBackground, scheme) : null) ??
    schemeColor(scheme, "lt1") ??
    "#ffffff";

  const titleStyle = masterDocument?.getElementsByTagNameNS(
    PRESENTATION_NS,
    "titleStyle",
  )[0];
  const bodyStyle = masterDocument?.getElementsByTagNameNS(
    PRESENTATION_NS,
    "bodyStyle",
  )[0];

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

  const text = bestContrast(resolvedBackground, [
    bodyColor,
    titleColor,
    schemeColor(scheme, "dk1") ?? "#111827",
    schemeColor(scheme, "lt1") ?? "#ffffff",
  ]);

  const accent1 = (scheme.accent1 ?? "").replace("#", "");
  const stock =
    (GENERIC_NAMES.has(declaredName.toLowerCase()) || declaredName === "") &&
    STOCK_ACCENT1.has(accent1);

  const theme = SlideThemeSchema.parse({
    id: CUSTOM_SLIDE_THEME_ID,
    name: "Imported theme",
    source: "custom",
    background: resolvedBackground,
    surface: mix(resolvedBackground, text, 0.07),
    primary: readableAccent(titleColor, resolvedBackground, text),
    accent: readableAccent(accent, resolvedBackground, text),
    text,
    muted: mix(text, resolvedBackground, 0.4),
    headingFont: fontStack(majorFont, FALLBACK_HEADING_FONT),
    bodyFont: fontStack(minorFont, FALLBACK_BODY_FONT),
    headerStyle: "bar",
  });

  return { theme, stock, declaredName };
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface ShapeInfo {
  rect: Rect | null;
  fill: string | null;
}

interface RunInfo {
  color: string | null;
  font: string | null;
  size: number;
  chars: number;
}

interface PartAnalysis {
  background: string | null;
  shapes: ShapeInfo[];
  runs: RunInfo[];
}

function srgbIn(container: Element | undefined | null): string | null {
  const srgb = container?.getElementsByTagNameNS(DRAWING_NS, "srgbClr")[0];
  return normalizeHex(srgb?.getAttribute("val"));
}

function directChild(parent: Element, localName: string): Element | undefined {
  return Array.from(parent.children).find((child) => child.localName === localName);
}

function analysePart(
  xml: string | null,
  slideSize: { w: number; h: number },
): PartAnalysis {
  const empty: PartAnalysis = { background: null, shapes: [], runs: [] };
  const document = xml ? parseXml(xml) : null;
  if (!document) return empty;

  const bgPr = document.getElementsByTagNameNS(PRESENTATION_NS, "bgPr")[0];
  const bgFill = bgPr ? directChild(bgPr, "solidFill") : undefined;
  const background = srgbIn(bgFill);

  const shapes: ShapeInfo[] = [];
  for (const shape of Array.from(document.getElementsByTagNameNS(PRESENTATION_NS, "sp"))) {
    const spPr = directChild(shape, "spPr");
    if (!spPr) continue;
    const fill = srgbIn(directChild(spPr, "solidFill"));
    const xfrm = directChild(spPr, "xfrm");
    const off = xfrm ? directChild(xfrm, "off") : undefined;
    const ext = xfrm ? directChild(xfrm, "ext") : undefined;
    const rect =
      off && ext
        ? {
            x: Number(off.getAttribute("x")) / slideSize.w,
            y: Number(off.getAttribute("y")) / slideSize.h,
            w: Number(ext.getAttribute("cx")) / slideSize.w,
            h: Number(ext.getAttribute("cy")) / slideSize.h,
          }
        : null;
    shapes.push({ rect, fill });
  }

  const runs: RunInfo[] = [];
  for (const run of Array.from(document.getElementsByTagNameNS(DRAWING_NS, "r"))) {
    const rPr = directChild(run, "rPr");
    const chars = directChild(run, "t")?.textContent?.length ?? 0;
    if (!rPr || chars === 0) continue;
    const latin = directChild(rPr, "latin")?.getAttribute("typeface")?.trim();
    runs.push({
      color: srgbIn(directChild(rPr, "solidFill")),
      font: latin && !latin.startsWith("+") ? latin : null,
      size: Number(rPr.getAttribute("sz")) || 0,
      chars,
    });
  }

  return { background, shapes, runs };
}

interface Relationship {
  type: string;
  target: string;
}

function resolvePartPath(base: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const segments = base.split("/").slice(0, -1);
  for (const piece of target.split("/")) {
    if (piece === "..") segments.pop();
    else if (piece !== ".") segments.push(piece);
  }
  return segments.join("/");
}

async function readRelationships(
  zip: JSZip,
  partPath: string,
): Promise<Relationship[]> {
  const slash = partPath.lastIndexOf("/");
  const relsPath = `${partPath.slice(0, slash + 1)}_rels/${partPath.slice(slash + 1)}.rels`;
  const xml = await zip.file(relsPath)?.async("string");
  const document = xml ? parseXml(xml) : null;
  if (!document) return [];
  return Array.from(document.getElementsByTagNameNS("*", "Relationship")).map(
    (node) => ({
      type: node.getAttribute("Type") ?? "",
      target: resolvePartPath(partPath, node.getAttribute("Target") ?? ""),
    }),
  );
}

const relatedByType = (rels: Relationship[], suffix: string) =>
  rels.find((rel) => rel.type.endsWith(`/${suffix}`))?.target ?? null;

function naturalSort(paths: string[]): string[] {
  return [...paths].sort((a, b) => {
    const na = Number(/(\d+)\.xml$/.exec(a)?.[1] ?? 0);
    const nb = Number(/(\d+)\.xml$/.exec(b)?.[1] ?? 0);
    return na - nb;
  });
}

async function readOrderedSlides(zip: JSZip): Promise<string[]> {
  const fallback = naturalSort(
    Object.keys(zip.files).filter((path) => /^ppt\/slides\/slide\d+\.xml$/.test(path)),
  );
  const presentation = await zip.file("ppt/presentation.xml")?.async("string");
  const document = presentation ? parseXml(presentation) : null;
  if (!document) return fallback;

  const rels = await zip
    .file("ppt/_rels/presentation.xml.rels")
    ?.async("string");
  const relsDocument = rels ? parseXml(rels) : null;
  if (!relsDocument) return fallback;
  const targets = new Map<string, string>();
  for (const node of Array.from(relsDocument.getElementsByTagNameNS("*", "Relationship"))) {
    targets.set(
      node.getAttribute("Id") ?? "",
      resolvePartPath("ppt/presentation.xml", node.getAttribute("Target") ?? ""),
    );
  }

  const ordered = Array.from(document.getElementsByTagNameNS(PRESENTATION_NS, "sldId"))
    .map((node) => {
      const id =
        node.getAttribute("r:id") ??
        node.getAttributeNS(
          "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
          "id",
        );
      return id ? targets.get(id) : undefined;
    })
    .filter((path): path is string => Boolean(path && zip.file(path)));
  return ordered.length > 0 ? ordered : fallback;
}

async function readSlideSize(zip: JSZip): Promise<{ w: number; h: number }> {
  const xml = await zip.file("ppt/presentation.xml")?.async("string");
  const size = xml
    ? parseXml(xml)?.getElementsByTagNameNS(PRESENTATION_NS, "sldSz")[0]
    : undefined;
  const w = Number(size?.getAttribute("cx"));
  const h = Number(size?.getAttribute("cy"));
  return w > 0 && h > 0 ? { w, h } : DEFAULT_SLIDE_EMU;
}

/** The master's own theme, found by following relationships, never by file name. */
async function findThemeParts(
  zip: JSZip,
): Promise<{ themePath: string | null; masterPath: string | null }> {
  const presentationRels = await readRelationships(zip, "ppt/presentation.xml");
  let masterPath = relatedByType(presentationRels, "slideMaster");
  if (!masterPath || !zip.file(masterPath)) {
    masterPath =
      naturalSort(
        Object.keys(zip.files).filter((path) =>
          /^ppt\/slideMasters\/slideMaster\d+\.xml$/.test(path),
        ),
      )[0] ?? null;
  }

  let themePath: string | null = null;
  if (masterPath) {
    themePath = relatedByType(await readRelationships(zip, masterPath), "theme");
  }
  if (!themePath || !zip.file(themePath)) {
    themePath =
      naturalSort(
        Object.keys(zip.files).filter((path) => /^ppt\/theme\/theme\d+\.xml$/.test(path)),
      )[0] ?? null;
  }
  return { themePath, masterPath };
}

const isWhitish = (hex: string) => luminance(hex) > 0.9;

function pickCounted(counts: Map<string, number>, skip: (hex: string) => boolean) {
  let best: string | null = null;
  for (const [hex, count] of counts) {
    if (skip(hex)) continue;
    if (best === null || count > (counts.get(best) ?? 0)) best = hex;
  }
  return best;
}

interface SlideDerived {
  background: string | null;
  surface: string | null;
  primary: string | null;
  accent: string | null;
  text: string | null;
  headingFont: string | null;
  bodyFont: string | null;
  headerStyle: ThemeHeaderStyle;
}

/**
 * PptxGenJS decks, and many real decks, keep the stock Office scheme and draw
 * their design as direct fills and run properties. Read those instead.
 */
function deriveFromSlides(
  parts: PartAnalysis[],
  headerParts: PartAnalysis[],
  firstSlide: PartAnalysis | undefined,
): SlideDerived {
  const fullBleed = (shape: ShapeInfo) =>
    Boolean(shape.rect && shape.rect.w >= 0.95 && shape.rect.h >= 0.95);

  const background =
    headerParts.map((part) => part.background).find(Boolean) ??
    [firstSlide, ...headerParts]
      .flatMap((part) => part?.shapes ?? [])
      .find((shape) => fullBleed(shape) && shape.fill)?.fill ??
    null;
  const bgForContrast = background ?? "#ffffff";

  const fills = new Map<string, number>();
  const areas = new Map<string, number>();
  for (const part of [...parts, ...headerParts]) {
    for (const shape of part.shapes) {
      if (!shape.fill || fullBleed(shape)) continue;
      fills.set(shape.fill, (fills.get(shape.fill) ?? 0) + 1);
      const area = shape.rect ? shape.rect.w * shape.rect.h : 0;
      areas.set(shape.fill, (areas.get(shape.fill) ?? 0) + area);
    }
  }

  const surfaceLike = (hex: string) => contrast(bgForContrast, hex) < 1.25;
  let surface: string | null = null;
  for (const hex of fills.keys()) {
    if (!surfaceLike(hex) || hex === background) continue;
    if (surface === null || (areas.get(hex) ?? 0) > (areas.get(surface) ?? 0)) surface = hex;
  }

  const runs = parts.flatMap((part) => part.runs);
  const titleRun = [...runs]
    .filter((run) => run.color && contrast(bgForContrast, run.color) >= 2)
    .sort((a, b) => b.size - a.size)[0];
  const primary = titleRun?.color ?? null;

  const accent = pickCounted(
    fills,
    (hex) =>
      hex === background ||
      hex === surface ||
      hex === primary ||
      isWhitish(hex) ||
      surfaceLike(hex),
  );

  const colorChars = new Map<string, number>();
  const fontChars = new Map<string, number>();
  for (const run of runs) {
    if (run.color && run.color !== primary && contrast(bgForContrast, run.color) >= 2) {
      colorChars.set(run.color, (colorChars.get(run.color) ?? 0) + run.chars);
    }
    if (run.font && run.size < 2400 && !/consolas|courier/i.test(run.font)) {
      fontChars.set(run.font, (fontChars.get(run.font) ?? 0) + run.chars);
    }
  }
  const text = pickCounted(colorChars, () => false);
  const bodyFont = pickCounted(fontChars, () => false);

  let headerStyle: ThemeHeaderStyle = "rule";
  for (const part of [...parts, ...headerParts]) {
    for (const { rect, fill } of part.shapes) {
      if (!rect || !fill || fullBleed({ rect, fill })) continue;
      if (rect.w >= 0.9 && rect.h <= 0.04 && rect.y <= 0.02) headerStyle = "bar";
      else if (headerStyle !== "bar" && rect.h >= 0.9 && rect.w <= 0.03 && rect.x <= 0.02) {
        headerStyle = "side";
      }
    }
  }

  return {
    background,
    surface,
    primary,
    accent,
    text,
    headingFont: titleRun?.font ?? null,
    bodyFont,
    headerStyle,
  };
}

/**
 * Recovers a palette and font pairing from a .pptx. Returns a warning and no
 * theme when the file only carries the stock Office look.
 */
export async function parsePptxTheme(
  data: ArrayBuffer | Uint8Array,
  fileName: string,
): Promise<PptxThemeImport> {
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

  const { themePath, masterPath } = await findThemeParts(zip);
  const themeFile = themePath ? zip.file(themePath) : null;
  if (!themeFile) {
    throw new Error(
      "No PowerPoint theme was found in this file. Choose a .pptx file that contains a theme.",
    );
  }

  const themeXml = await themeFile.async("string");
  const masterXml = masterPath
    ? ((await zip.file(masterPath)?.async("string")) ?? null)
    : null;

  const slideSize = await readSlideSize(zip);
  const slidePaths = (await readOrderedSlides(zip)).slice(0, MAX_SAMPLED_SLIDES);
  const slideParts: PartAnalysis[] = [];
  for (const path of slidePaths) {
    slideParts.push(
      analysePart((await zip.file(path)?.async("string")) ?? null, slideSize),
    );
  }

  const headerParts: PartAnalysis[] = [];
  const layoutPath = slidePaths[0]
    ? relatedByType(await readRelationships(zip, slidePaths[0]), "slideLayout")
    : null;
  if (layoutPath) {
    headerParts.push(
      analysePart((await zip.file(layoutPath)?.async("string")) ?? null, slideSize),
    );
  }
  headerParts.push(analysePart(masterXml, slideSize));

  const name = fileBaseName(fileName);
  const schemeResult = readSchemeTheme(
    themeXml,
    masterXml,
    slideParts[0]?.background ?? headerParts.map((p) => p.background).find(Boolean) ?? null,
  );
  const declared = schemeResult.declaredName;
  const themeName = (
    declared && !GENERIC_NAMES.has(declared.toLowerCase()) ? declared : `${name} theme`
  ).slice(0, 80);

  if (!schemeResult.stock) {
    return {
      theme: { ...schemeResult.theme, name: themeName },
      warning: null,
      origin: "scheme",
    };
  }

  const derived = deriveFromSlides(slideParts, headerParts, slideParts[0]);
  const foundCustom =
    Boolean(derived.primary || derived.accent) ||
    Boolean(derived.background && derived.background !== "#ffffff");
  if (!foundCustom) {
    return { theme: null, warning: STOCK_OFFICE_WARNING, origin: "none" };
  }

  const background = derived.background ?? "#ffffff";
  const text =
    derived.text ?? bestContrast(background, ["#1f2937", "#111827", "#ffffff"]);
  const primary = derived.primary ?? derived.accent ?? text;
  const accent = derived.accent ?? primary;

  return {
    theme: SlideThemeSchema.parse({
      id: CUSTOM_SLIDE_THEME_ID,
      name: themeName,
      source: "custom",
      background,
      surface: derived.surface ?? mix(background, text, 0.07),
      primary,
      accent,
      text,
      muted: mix(text, background, 0.4),
      headingFont: fontStack(derived.headingFont, FALLBACK_HEADING_FONT),
      bodyFont: fontStack(derived.bodyFont ?? derived.headingFont, FALLBACK_BODY_FONT),
      headerStyle: derived.headerStyle,
    }),
    warning: null,
    origin: "slides",
  };
}

export async function extractPptxTheme(file: File): Promise<PptxThemeImport> {
  return parsePptxTheme(await file.arrayBuffer(), file.name);
}
