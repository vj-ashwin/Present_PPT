import { layoutShowsVisual, resolveSlideVisual } from "@/lib/visuals/resolve-slide-visual";
import type { Slide, SlideBox, SlideBoxKind } from "@/lib/validation/slide-schema";

/** Geometry is in percent of the slide. Margins mirror the preview/export. */
const MARGIN_X = 4.8;
const CONTENT_W = 90.4;
const TITLE_BOX = { x: MARGIN_X, y: 10.6, w: CONTENT_W, h: 8.2 };
const BODY_Y = 22;
/** Room a subtitle takes above the content, as in the export. */
const SUBTITLE_H = 8;
const BODY_H = 68;
const MIN_SIZE = 4;

export const MAX_BOXES = 16;

type BoxRect = Pick<SlideBox, "x" | "y" | "w" | "h">;

const round = (value: number) => Math.round(value * 100) / 100;

export function clampRect(rect: BoxRect): BoxRect {
  const w = Math.min(100, Math.max(MIN_SIZE, rect.w));
  const h = Math.min(100, Math.max(MIN_SIZE, rect.h));
  return {
    w: round(w),
    h: round(h),
    x: round(Math.min(100 - w, Math.max(0, rect.x))),
    y: round(Math.min(100 - h, Math.max(0, rect.y))),
  };
}

function hasContent(items: string[] | undefined): boolean {
  return Boolean(items?.some((item) => item.trim()));
}

/**
 * Text of a two-column slide. A column without its own text shows its half of
 * the bullets, on the canvas and in the export alike.
 */
export function columnItems(slide: Pick<Slide, "layout" | "bullets" | "leftColumn" | "rightColumn">): {
  left: string[];
  right: string[];
} {
  const bullets = slide.layout === "TwoColumn" ? slide.bullets : [];
  const half = Math.ceil(bullets.length / 2);
  const filled = (items: string[] | undefined) => (items ?? []).filter((item) => item.trim());
  const left = filled(slide.leftColumn);
  const right = filled(slide.rightColumn);
  return {
    left: left.length > 0 ? left : bullets.slice(0, half),
    right: right.length > 0 ? right : bullets.slice(half),
  };
}

/** Stores an edited column; borrowed bullets become the columns' own text. */
export function columnPatch(slide: Slide, side: "left" | "right", items: string[]): Partial<Slide> {
  const shown = { ...columnItems(slide), [side]: items };
  return {
    leftColumn: shown.left,
    rightColumn: shown.right,
    ...(slide.layout === "TwoColumn" ? { bullets: unusedColumnBullets(slide) } : {}),
  };
}

/** Bullets hidden because a column has its own text. */
export function unusedColumnBullets(slide: Pick<Slide, "bullets" | "leftColumn" | "rightColumn">): string[] {
  const half = Math.ceil(slide.bullets.length / 2);
  return [
    ...(hasContent(slide.leftColumn) ? slide.bullets.slice(0, half) : []),
    ...(hasContent(slide.rightColumn) ? slide.bullets.slice(half) : []),
  ];
}

/** Boxes derived from a slide's layout, matching how the draft renders it. */
export function defaultBoxes(slide: Slide): SlideBox[] {
  const boxes: SlideBox[] = [];
  const isCover = slide.layout === "Title";
  const visual = resolveSlideVisual(slide);
  const sideVisual = visual.kind !== "none" && layoutShowsVisual(slide.layout);
  const bodyW = sideVisual ? 52 : CONTENT_W;

  if (isCover) {
    boxes.push({ id: "title", kind: "title", x: MARGIN_X, y: 17.3, w: sideVisual ? 49.7 : CONTENT_W, h: 21.4 });
    if (hasContent(slide.bullets)) {
      boxes.push({ id: "body", kind: "body", x: MARGIN_X, y: 64.6, w: CONTENT_W, h: 25.4 });
    }
    if (sideVisual) {
      boxes.push({ id: "visual", kind: "visual", x: 56.8, y: 13.3, w: 38.4, h: 50 });
    }
    return boxes;
  }

  boxes.push({ id: "title", kind: "title", ...TITLE_BOX });

  const equationH = slide.equation?.trim() ? 9 : 0;
  const subtitleH = slide.subtitle?.trim() ? SUBTITLE_H : 0;
  const bodyY = BODY_Y + subtitleH;
  const bodyH = BODY_H - subtitleH - (equationH ? equationH + 2 : 0);

  if (slide.layout === "ComparisonTable" && slide.table) {
    boxes.push({ id: "table", kind: "table", x: MARGIN_X, y: bodyY, w: CONTENT_W, h: hasContent(slide.bullets) ? 52 - subtitleH : bodyH });
    if (hasContent(slide.bullets)) {
      boxes.push({ id: "body", kind: "body", x: MARGIN_X, y: 77, w: CONTENT_W, h: 13 });
    }
  } else if (slide.layout === "TwoColumn") {
    const columnsW = sideVisual ? 58 : CONTENT_W;
    const colW = (columnsW - 2.4) / 2;
    boxes.push({ id: "left", kind: "left", x: MARGIN_X, y: bodyY, w: round(colW), h: bodyH });
    boxes.push({ id: "right", kind: "right", x: round(MARGIN_X + colW + 2.4), y: bodyY, w: round(colW), h: bodyH });
  } else if (hasContent(slide.bullets) || !sideVisual) {
    boxes.push({ id: "body", kind: "body", x: MARGIN_X, y: bodyY, w: bodyW, h: bodyH });
  }

  if (sideVisual) {
    boxes.push({ id: "visual", kind: "visual", x: 58.5, y: bodyY, w: 36.7, h: bodyH });
  }
  if (equationH) {
    boxes.push({ id: "equation", kind: "equation", x: MARGIN_X, y: round(bodyY + bodyH + 2), w: CONTENT_W, h: equationH });
  }
  return boxes;
}

/**
 * The boxes to draw: the slide's own boxes (or layout defaults), with the
 * visual box kept in step with whether a visual currently exists.
 */
export function boxesForSlide(slide: Slide): SlideBox[] {
  const base = slide.boxes?.length ? slide.boxes : defaultBoxes(slide);
  const visual = resolveSlideVisual(slide);
  const hasVisualBox = base.some((box) => box.kind === "visual");

  if (visual.kind === "none") {
    return base.filter((box) => box.kind !== "visual");
  }
  if (hasVisualBox) return base;

  const slot = defaultBoxes({ ...slide, boxes: undefined }).find((box) => box.kind === "visual");
  return [...base, slot ?? { id: "visual", kind: "visual", x: 58.5, y: BODY_Y, w: 36.7, h: BODY_H }];
}

export function updateBox(boxes: SlideBox[], id: string, rect: BoxRect): SlideBox[] {
  return boxes.map((box) => (box.id === id ? { ...box, ...clampRect(rect) } : box));
}

let counter = 0;
export function newBoxId(prefix = "text"): string {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}${counter.toString(36)}`;
}

export function makeTextBox(bullets: string[] = ["New text"], rect?: Partial<BoxRect>): SlideBox {
  return {
    id: newBoxId(),
    kind: "text",
    bullets,
    ...clampRect({ x: 20, y: 30, w: 40, h: 22, ...rect }),
  };
}

/** Every kind except the title can be deleted; the title is required content. */
export function canDeleteBox(kind: SlideBoxKind): boolean {
  return kind !== "title";
}

/** Kinds that can be dragged onto another slide in the slide list. */
export function canMoveBoxToSlide(kind: SlideBoxKind): boolean {
  return kind === "text" || kind === "body" || kind === "left" || kind === "right" || kind === "visual";
}

export interface BoxMovePatch {
  source: Partial<Slide>;
  target: Partial<Slide>;
}

function bulletsOf(slide: Slide, box: SlideBox): string[] {
  if (box.kind === "body") return slide.bullets;
  if (box.kind === "left" || box.kind === "right") return columnItems(slide)[box.kind];
  return box.bullets ?? [];
}

/**
 * Text moved between slides becomes a text box on the target and is removed
 * from the source. Visuals are handled separately because stored images are
 * owned by the server.
 */
export function planTextBoxMove(
  source: Slide,
  target: Slide,
  boxId: string,
): BoxMovePatch | null {
  const sourceBoxes = boxesForSlide(source);
  const box = sourceBoxes.find((candidate) => candidate.id === boxId);
  if (!box || !["text", "body", "left", "right"].includes(box.kind)) return null;

  const bullets = bulletsOf(source, box).filter((item) => item.trim()).slice(0, 7);
  if (bullets.length === 0) return null;

  const remaining = sourceBoxes.filter((candidate) => candidate.id !== boxId);
  const sourcePatch: Partial<Slide> = { boxes: remaining };
  if (box.kind === "body") sourcePatch.bullets = [];
  if (box.kind === "left" || box.kind === "right") {
    Object.assign(sourcePatch, columnPatch(source, box.kind, []));
  }

  const targetBoxes = boxesForSlide(target);
  const moved = makeTextBox(bullets, { x: box.x, y: box.y, w: box.w, h: box.h });
  return {
    source: sourcePatch,
    target: { boxes: [...targetBoxes, moved].slice(0, MAX_BOXES) },
  };
}

/** Moves a diagram (Mermaid) between slides; images use the server route. */
export function planDiagramMove(source: Slide, target: Slide): BoxMovePatch | null {
  if (!source.mermaidCode?.trim()) return null;
  const rect = boxesForSlide(source).find((box) => box.kind === "visual");
  const targetBoxes = boxesForSlide({ ...target, mermaidCode: source.mermaidCode }).filter(
    (box) => box.kind !== "visual",
  );
  const slot: SlideBox = {
    id: "visual",
    kind: "visual",
    ...clampRect(rect ?? { x: 58.5, y: BODY_Y, w: 36.7, h: BODY_H }),
  };
  return {
    source: {
      mermaidCode: undefined,
      mermaidType: undefined,
      visual: undefined,
      visualPreference: undefined,
      boxes: boxesForSlide(source).filter((box) => box.kind !== "visual"),
    },
    target: {
      mermaidCode: source.mermaidCode,
      mermaidType: source.mermaidType,
      visual: { activeMode: "mermaid" },
      visualPreference: "diagram",
      boxes: [...targetBoxes, slot],
    },
  };
}

/** Moves a hotlinked (URL) image; stored images use the server route. */
export function planRemoteImageMove(source: Slide, target: Slide): BoxMovePatch | null {
  if (!source.image) return null;
  const rect = boxesForSlide(source).find((box) => box.kind === "visual");
  const targetBoxes = boxesForSlide({ ...target, image: source.image }).filter(
    (box) => box.kind !== "visual",
  );
  const slot: SlideBox = {
    id: "visual",
    kind: "visual",
    ...clampRect(rect ?? { x: 58.5, y: BODY_Y, w: 36.7, h: BODY_H }),
  };
  return {
    source: {
      image: undefined,
      visual: undefined,
      visualPreference: undefined,
      boxes: boxesForSlide(source).filter((box) => box.kind !== "visual"),
    },
    target: {
      image: source.image,
      visual: { activeMode: "image" },
      visualPreference: "image",
      boxes: [...targetBoxes, slot],
    },
  };
}
