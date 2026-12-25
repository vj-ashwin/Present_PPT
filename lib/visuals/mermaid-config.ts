import type { MermaidConfig } from "mermaid";

/**
 * Shared by the on-screen renderer and the export rasterizer so both draw the
 * same diagram. `strict` matters: diagram code comes from AI output that may
 * quote uploaded documents, and looser levels keep `javascript:` links.
 */
export const MERMAID_CONFIG: MermaidConfig = {
  startOnLoad: false,
  securityLevel: "strict",
  // A neutral palette keeps diagrams visually subordinate to the deck's theme;
  // Mermaid's default palette is bright neon.
  theme: "neutral",
  // HTML labels use <foreignObject>, which taints the canvas when the diagram
  // is rasterized for PPTX export. SVG text labels stay crisp and keep
  // canvas.toDataURL() usable.
  htmlLabels: false,
  fontFamily:
    '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  // Wider wrapping keeps long labels such as "Re-contamination" on one line
  // instead of breaking mid-word.
  flowchart: {
    wrappingWidth: 260,
    nodeSpacing: 40,
    rankSpacing: 55,
  },
};

/** Second barrier behind Mermaid's own sanitizing. Browser only. */
export async function sanitizeDiagramSvg(svg: string): Promise<string> {
  const { default: DOMPurify } = await import("dompurify");
  return DOMPurify.sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    ADD_TAGS: ["style"],
    FORBID_TAGS: ["a", "script", "foreignObject", "image"],
  });
}
