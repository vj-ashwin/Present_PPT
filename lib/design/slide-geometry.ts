/**
 * Slide geometry shared by the .pptx export (inches) and the on-screen
 * preview (container-query width units), so the header zone cannot drift
 * between the two.
 */
export const SLIDE_WIDTH_IN = 13.333;
export const SLIDE_HEIGHT_IN = 7.5;
export const MARGIN_IN = 0.65;
export const CONTENT_WIDTH_IN = SLIDE_WIDTH_IN - 2 * MARGIN_IN;

export const HEADER = {
  barHeight: 0.08,
  accentHeight: 0.025,
  sideWidth: 0.06,
  breadcrumbY: 0.48,
  breadcrumbHeight: 0.28,
  titleY: 0.8,
  titleHeight: 0.6,
  ruleY: 1.45,
  ruleHeight: 0.02,
  ruleWidthShare: 0.18,
} as const;

export const CONTENT_ZONE_Y = 1.6;
export const CONTENT_ZONE_BOTTOM = 6.85;
export const FOOTER_Y = 6.95;

/** Converts inches on the 13.333in-wide slide to `cqw` units. */
export function inchesToCqw(inches: number): number {
  return (inches / SLIDE_WIDTH_IN) * 100;
}
