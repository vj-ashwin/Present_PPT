import type { Slide } from "@/lib/validation/slide-schema";

export type SlideVisualInput = Pick<
  Slide,
  "image" | "storedImage" | "mermaidCode" | "mermaidType" | "visualPreference" | "visual" | "title"
>;

export type SlideVisual =
  | {
      kind: "image";
      source:
        | { type: "stored"; storagePath: string; displayUrl?: string }
        | { type: "remote"; url: string; thumbnailUrl?: string };
      alt: string;
    }
  | {
      kind: "diagram";
      source: { code: string; type?: string };
      alt: string;
    }
  | { kind: "none"; source: null; alt: string };

export interface ResolveOptions {
  /**
   * The export can only place a diagram that was rasterized in the browser.
   * Passing false makes the resolver fall back to the image instead of
   * leaving the visual pane empty.
   */
  diagramAvailable?: boolean;
}

function imageVisual(slide: SlideVisualInput): SlideVisual | null {
  const stored = slide.storedImage;
  if (stored) {
    return {
      kind: "image",
      source: {
        type: "stored",
        storagePath: stored.storagePath,
        ...(stored.displayUrl ? { displayUrl: stored.displayUrl } : {}),
      },
      alt: stored.alt || slide.title,
    };
  }

  const remote = slide.image;
  if (remote?.url) {
    return {
      kind: "image",
      source: {
        type: "remote",
        url: remote.url,
        ...(remote.thumbnailUrl ? { thumbnailUrl: remote.thumbnailUrl } : {}),
      },
      alt: remote.title || slide.title,
    };
  }

  return null;
}

/**
 * Single source of truth for which visual a slide shows. The preview and the
 * .pptx export both call this so they can never disagree. A chosen image wins
 * over the auto-generated diagram unless the teacher switched to the diagram;
 * the diagram data is always kept so they can switch back.
 */
export function resolveSlideVisual(
  slide: SlideVisualInput,
  options: ResolveOptions = {},
): SlideVisual {
  const { diagramAvailable = true } = options;
  const code = slide.mermaidCode?.trim();
  const diagram: SlideVisual | null =
    code && diagramAvailable
      ? {
          kind: "diagram",
          source: {
            code,
            ...(slide.mermaidType ? { type: slide.mermaidType } : {}),
          },
          alt: `${slide.title} diagram`,
        }
      : null;
  const image = imageVisual(slide);

  const mode =
    slide.visual?.activeMode ??
    (slide.visualPreference === "diagram"
      ? "mermaid"
      : slide.visualPreference === "image"
        ? "image"
        : null);
  if (mode === "mermaid" && diagram) return diagram;
  if (image) return image;
  if (diagram) return diagram;

  return { kind: "none", source: null, alt: "" };
}

/** Layouts that reserve a picture area in both the preview and the export. */
const VISUAL_LAYOUTS = new Set<string>([
  "Definition",
  "Summary",
  "ExamQA",
  "WorkedExample",
  "ConceptDiagram",
  "TwoColumn",
  "Title",
]);

export function layoutShowsVisual(layout: string): boolean {
  return VISUAL_LAYOUTS.has(layout);
}

export function hasImageAndDiagram(slide: SlideVisualInput): boolean {
  return Boolean(
    (slide.storedImage || slide.image?.url) && slide.mermaidCode?.trim(),
  );
}
