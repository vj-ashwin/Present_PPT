/**
 * Finds all visible Mermaid SVG elements in the current document, renders them
 * to an offscreen canvas at 2x device pixel ratio, and returns a map of
 * slideId -> PNG data URL. This allows server-side PPTX export to include
 * crisp diagrams without requiring headless Chromium.
 */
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
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio ?? 2 : 2;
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

    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) continue;

    // White background for diagrams
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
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

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}
