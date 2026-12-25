/**
 * Finds all visible Mermaid SVG elements in the current document, renders them
 * to an offscreen canvas at 2x device pixel ratio, and returns a map of
 * slideId -> PNG data URL. This allows server-side PPTX export to include
 * crisp diagrams without requiring headless Chromium.
 */
import { MERMAID_CONFIG, sanitizeDiagramSvg } from "@/lib/visuals/mermaid-config";
import { prepareMermaidCode } from "@/lib/visuals/mermaid-svg";

/**
 * A diagram is placed about 6.5in wide on a slide, so it needs roughly 2x that
 * in pixels to stay sharp when projected. Capped to keep canvases small.
 */
const TARGET_PIXEL_WIDTH = 1400;
const MAX_CANVAS_SIDE = 4096;

function rasterScale(width: number, height: number): number {
  const wanted = Math.max(2, Math.ceil(TARGET_PIXEL_WIDTH / width));
  const limit = Math.floor(MAX_CANVAS_SIDE / Math.max(width, height));
  return Math.max(1, Math.min(wanted, 4, limit));
}

export async function rasterizeMermaidSvgs(): Promise<Record<string, string>> {
  const result: Record<string, string> = {};

  // Find all mermaid output containers
  const containers = document.querySelectorAll(".mermaid-output");
  for (const container of containers) {
    const svg = container.querySelector("svg");
    if (!svg) continue;

    // Find the closest slide container to get the slide ID
    const slideContainer = container.closest("[data-slide-id]");
    const slideId = slideContainer?.getAttribute("data-slide-id") ?? `slide-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    // Get the SVG markup
    const svgMarkup = svg.outerHTML;
    if (!svgMarkup) continue;

    // Create an offscreen canvas at 2x DPR for crisp rendering
    const bbox = svg.getBoundingClientRect();

    // Use the SVG's viewBox if available, otherwise fall back to bbox
    let width = bbox.width;
    let height = bbox.height;
    const viewBox = svg.getAttribute("viewBox");
    if (viewBox) {
      const [, , vbWidth, vbHeight] = viewBox.split(" ").map(Number);
      if (Number.isFinite(vbWidth) && Number.isFinite(vbHeight)) {
        width = vbWidth;
        height = vbHeight;
      }
    }

    // Minimum size guard
    if (width <= 0 || height <= 0) continue;

    const dpr = rasterScale(width, height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) continue;

    // Keep the diagram background transparent so it inherits the slide color.
    ctx.scale(dpr, dpr);

    // Draw SVG to canvas via blob URL
    const svgBlob = new Blob([svgMarkup], { type: "image/svg+xml" });
    const svgUrl = URL.createObjectURL(svgBlob);

    try {
      const img = await loadImage(svgUrl);
      ctx.drawImage(img, 0, 0, width, height);

      // Convert to PNG data URL
      const pngDataUrl = canvas.toDataURL("image/png");
      result[slideId] = pngDataUrl;
    } catch (err) {
      console.warn(`Failed to rasterize Mermaid for slide ${slideId}:`, err);
    } finally {
      URL.revokeObjectURL(svgUrl);
    }
  }

  return result;
}

/**
 * Rasterizes ALL Mermaid diagrams in a deck by rendering each slide's
 * mermaidCode to SVG via mermaid.js, then converting to PNG.
 * This ensures ALL slides' diagrams are included in the export, not just
 * the ones currently visible in the DOM.
 */
export async function rasterizeAllDeckDiagrams(deck: {
  slides: Array<{
    id: string;
    mermaidCode?: string;
    mermaidType?: string;
  }>;
}, onProgress?: (done: number, total: number) => void): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  const total = deck.slides.filter((slide) => slide.mermaidCode).length;
  let done = 0;

  // Load mermaid dynamically
  const mermaid = await loadMermaid();

  for (const slide of deck.slides) {
    if (!slide.mermaidCode) continue;
    onProgress?.(done, total);
    done += 1;

    try {
      // Render mermaid to SVG
      const renderId = `present-ppt-export-${slide.id}-${Date.now()}`;
      const rendered = await mermaid.render(
        renderId,
        prepareMermaidCode(slide.mermaidCode),
      );
      const svg = await sanitizeDiagramSvg(rendered.svg);

      // Parse the SVG to get dimensions
      const parser = new DOMParser();
      const svgDoc = parser.parseFromString(svg, "image/svg+xml");
      const svgElement = svgDoc.querySelector("svg");
      if (!svgElement) continue;

      // Get dimensions from viewBox or fallback
      let width = 800;
      let height = 600;
      const viewBox = svgElement.getAttribute("viewBox");
      if (viewBox) {
        const [, , vbWidth, vbHeight] = viewBox.split(" ").map(Number);
        if (Number.isFinite(vbWidth) && Number.isFinite(vbHeight)) {
          width = vbWidth;
          height = vbHeight;
        }
      }

      // Create canvas at 2x DPR
      const dpr = rasterScale(width, height);
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      const ctx = canvas.getContext("2d");
      if (!ctx) continue;

      // Transparent background so the diagram blends into the slide.
      ctx.scale(dpr, dpr);

      // Draw SVG to canvas via blob URL
      const svgBlob = new Blob([svg], { type: "image/svg+xml" });
      const svgUrl = URL.createObjectURL(svgBlob);

      try {
        const img = await loadImage(svgUrl);
        ctx.drawImage(img, 0, 0, width, height);

        // Convert to PNG data URL
        const pngDataUrl = canvas.toDataURL("image/png");
        result[slide.id] = pngDataUrl;
      } catch (err) {
        console.warn(`Failed to rasterize Mermaid for slide ${slide.id}:`, err);
      } finally {
        URL.revokeObjectURL(svgUrl);
      }
    } catch (err) {
      console.warn(`Failed to render Mermaid for slide ${slide.id}:`, err);
    }
  }

  return result;
}

/**
 * Shrinks diagram images until they fit the upload limit together. Every round
 * redraws them from the originals, so quality is lost only once.
 */
export async function fitPngBudget(
  images: Record<string, string>,
  maxChars: number,
): Promise<Record<string, string>> {
  const size = (set: Record<string, string>) =>
    Object.values(set).reduce((sum, url) => sum + url.length, 0);

  let current = images;
  for (let scale = 0.75; size(current) > maxChars && scale > 0.2; scale *= 0.75) {
    const entries = await Promise.all(
      Object.entries(images).map(async ([id, url]) => {
        const image = await loadImage(url);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        const context = canvas.getContext("2d");
        if (!context) return [id, url] as const;
        context.imageSmoothingQuality = "high";
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        return [id, canvas.toDataURL("image/png")] as const;
      }),
    );
    current = Object.fromEntries(entries);
  }
  return current;
}

async function loadMermaid() {
  const mermaid = await import("mermaid");
  mermaid.default.initialize(MERMAID_CONFIG);
  return mermaid.default;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}
